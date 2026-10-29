"""Read-only structural/replay audit of a stopped PuzzleObservation session.

This does not certify causal inference, visual recognition, or complete world coverage.
Usage: python Tools/validate_observation.py Saved/AI/Sessions/<GUID> [--strict]
"""
import argparse
import copy
import json
from pathlib import Path


def audit(directory):
    directory = Path(directory)
    errors, warnings = [], []
    counts = {}
    entities, actions, outcomes = {}, {}, set()
    revision, sequence, last_time = 0, 0, -1.0
    layout, navigation = [], None
    session = level = None
    ended = False

    def require(condition, message):
        if not condition:
            raise ValueError(message)

    def entity_from(value):
        value = copy.deepcopy(value)
        key = value.pop("key")
        require(isinstance(key, str) and key, "invalid entity key")
        require(isinstance(value.get("state"), dict), "entity state is missing")
        return key, value

    try:
        current = json.loads((directory / "CurrentState.json").read_text(encoding="utf-8-sig"))
        require(current.get("schema_version") == 2, "unsupported snapshot schema")
        require(current.get("observation_extensions_version", 0) in (0, 1), "unsupported snapshot extensions")
        with (directory / "Observations.jsonl").open(encoding="utf-8-sig") as stream:
            for number, line in enumerate(stream, 1):
                require(bool(line.strip()), f"line {number}: blank journal record")
                event = json.loads(line)
                require(not ended, f"line {number}: event after session end")
                require(event.get("schema_version") == 2, f"line {number}: unsupported event schema")
                require(event.get("observation_extensions_version", 0) in (0, 1), f"line {number}: unsupported extensions")
                kind = event["type"]
                if sequence == 0:
                    require(kind == "session_started", "journal must begin with session_started")
                    session, level = event["session_id"], event["level_id"]
                else:
                    require(kind != "session_started", "duplicate session start")
                sequence += 1
                require(event["event_id"] == f"{session}:{sequence}", f"line {number}: missing/duplicate/out-of-order event")
                require(event["session_id"] == session and event["level_id"] == level, f"line {number}: mixed session or level")
                now = event["game_time_seconds"]
                require(isinstance(now, (int, float)) and now >= last_time, f"line {number}: invalid game time")
                last_time = now
                counts[kind] = counts.get(kind, 0) + 1
                if kind == "state_delta":
                    require(event["before_revision"] == revision and event["state_revision"] == revision + 1,
                            f"line {number}: discontinuous state revision")
                    revision += 1
                    if event.get("after_observation_gap"):
                        warnings.append(f"line {number}: state recovered after observation gap")
                    for key in event["removed_entity_keys"]:
                        require(key in entities, f"line {number}: removal of unknown entity")
                        del entities[key]
                    for value in event["added_entities"]:
                        key, data = entity_from(value)
                        require(key not in entities, f"line {number}: duplicate entity addition")
                        entities[key] = data
                    for change in event["changes"]:
                        key, prop = change["key"], change["property"]
                        require(key in entities, f"line {number}: change to unknown entity")
                        require(entities[key]["state"].get(prop) == change["before"], f"line {number}: before-value mismatch")
                        entities[key]["state"][prop] = change["after"]
                    for value in event.get("updated_entities", []):
                        key, data = entity_from(value)
                        require(key in entities, f"line {number}: update of unknown entity")
                        entities[key] = data
                    layout = event["layout"]
                    navigation = event.get("navigation", navigation)
                    if navigation:
                        for query in navigation["queries"]:
                            require(query["source_key"] in entities and query["target_key"] in entities,
                                    f"line {number}: navigation references unobserved entity")
                            require(query["status"] in ("unknown", "partial", "reachable", "unreachable"),
                                    f"line {number}: invalid navigation status")
                else:
                    require(event["state_revision"] == revision, f"line {number}: unexpected state revision")
                if kind == "action":
                    require(event["source_key"] in entities, f"line {number}: action source not observed")
                    actions[event["event_id"]] = (event["source_key"], event.get("origin"))
                elif kind == "action_result":
                    action_id = event["action_event_id"]
                    require(action_id in actions and action_id not in outcomes, f"line {number}: unknown/duplicate action result")
                    require(actions[action_id][0] == event["source_key"], f"line {number}: result source mismatch")
                    require(event["outcome"] in ("accepted", "rejected"), f"line {number}: invalid action outcome")
                    outcomes.add(action_id)
                elif kind in ("stage_started", "stage_completed"):
                    require(bool(event["stage_id"]), f"line {number}: empty stage id")
                elif kind == "validation_error":
                    warnings.append(f"line {number}: capture validation error")
                elif kind == "session_ended":
                    ended = True
        require(sequence > 0, "empty journal")
        require(current["session_id"] == session and current["level_id"] == level, "snapshot/journal identity mismatch")
        require(current["state_revision"] == revision, "snapshot/journal revision mismatch")
        require(current["entities"] == entities, "replayed entities differ from snapshot")
        require(current["layout"] == layout, "replayed layout differs from snapshot")
        require(current.get("navigation") == navigation, "replayed navigation differs from snapshot")
        if "last_event_sequence" in current:
            require(current["last_event_sequence"] == sequence, "snapshot/journal last event mismatch")
        require(current["sample_valid"], "latest observation sample is invalid")
        if current.get("io_error"):
            errors.append("snapshot reports recorder error")
        if not ended or current.get("recording"):
            warnings.append("session is active or has no clean end; stop recording before final audit")
        if current.get("entities_with_metadata_issues", 0):
            warnings.append("one or more entities have missing/conflicting public metadata")
        if navigation and not navigation.get("complete", True):
            warnings.append("navigation pair limit exceeded")
        pending = sum(origin == "interaction" and key not in outcomes for key, (_, origin) in actions.items())
        if current.get("observation_extensions_version") == 1:
            require(current["unresolved_action_count"] == pending, "pending-action ledger mismatch")
            if pending:
                warnings.append(f"{pending} interaction attempts have no reported outcome")
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        errors.append(str(exc))
    return {"ok": not errors, "errors": errors, "warnings": warnings,
            "event_counts": counts, "event_count": sequence, "entity_count": len(entities),
            "state_revision": revision, "clean_end": ended,
            "scope": "journal integrity and replay only; not causal, navigation, or gameplay validation"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("session_directory", type=Path)
    parser.add_argument("--strict", action="store_true", help="also fail on coverage or unfinished-session warnings")
    args = parser.parse_args()
    result = audit(args.session_directory)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 1 if result["errors"] or (args.strict and result["warnings"]) else 0


if __name__ == "__main__":
    raise SystemExit(main())
