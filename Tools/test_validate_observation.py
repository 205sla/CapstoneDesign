"""Synthetic journal integrity regressions; does not run Unreal or an AI model."""
import copy
import json
from pathlib import Path
import tempfile
import unittest

from validate_observation import audit


class ObservationAuditTests(unittest.TestCase):
    def fixture(self):
        entity = {"entity_id": "e", "state": {"active": "false"}, "scope_ids": ["room"]}
        events = []

        def event(kind, revision, **fields):
            result = {"schema_version": 2, "observation_extensions_version": 1,
                      "session_id": "s", "level_id": "level", "type": kind,
                      "event_id": f"s:{len(events) + 1}", "state_revision": revision,
                      "game_time_seconds": len(events) * 0.1, **fields}
            events.append(result)
            return result

        event("session_started", 0)
        event("state_delta", 1, before_revision=0, layout=[], removed_entity_keys=[],
              changes=[], added_entities=[{"key": "e", **copy.deepcopy(entity)}], updated_entities=[])
        event("action", 1, source_key="e", origin="interaction")
        event("state_delta", 2, before_revision=1, layout=[], removed_entity_keys=[], added_entities=[],
              updated_entities=[], changes=[{"key": "e", "property": "active", "before": "false", "after": "true"}])
        event("action_result", 2, action_event_id="s:3", source_key="e", outcome="accepted")
        event("stage_completed", 2, stage_id="room")
        event("session_ended", 2)
        entity["state"]["active"] = "true"
        current = {"schema_version": 2, "observation_extensions_version": 1,
                   "session_id": "s", "level_id": "level", "state_revision": 2,
                   "last_event_sequence": len(events), "entities": {"e": entity}, "layout": [],
                   "recording": False, "sample_valid": True, "io_error": "", "unresolved_action_count": 0}
        return events, current

    def run_audit(self, events, current, tail=""):
        with tempfile.TemporaryDirectory(prefix="observation-audit-") as directory:
            root = Path(directory)
            (root / "CurrentState.json").write_text(json.dumps(current), encoding="utf-8")
            (root / "Observations.jsonl").write_text(
                "".join(json.dumps(event) + "\n" for event in events) + tail, encoding="utf-8")
            return audit(root)

    def test_complete_replay_and_action_pair(self):
        result = self.run_audit(*self.fixture())
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["warnings"], [])

    def test_missing_event_detected(self):
        events, current = self.fixture()
        del events[2]
        self.assertFalse(self.run_audit(events, current)["ok"])

    def test_before_value_corruption_detected(self):
        events, current = self.fixture()
        events[3]["changes"][0]["before"] = "corrupt"
        self.assertFalse(self.run_audit(events, current)["ok"])

    def test_snapshot_mismatch_detected(self):
        events, current = self.fixture()
        current["entities"]["e"]["state"]["active"] = "false"
        self.assertFalse(self.run_audit(events, current)["ok"])

    def test_duplicate_result_detected(self):
        events, current = self.fixture()
        events[5].update(type="action_result", action_event_id="s:3", source_key="e", outcome="accepted")
        self.assertFalse(self.run_audit(events, current)["ok"])

    def test_result_cannot_reference_other_source(self):
        events, current = self.fixture()
        events[4]["source_key"] = "other"
        self.assertFalse(self.run_audit(events, current)["ok"])

    def test_component_removal_full_upsert(self):
        events, current = self.fixture()
        events[1]["added_entities"][0]["state"]["component.removed"] = "true"
        events[3]["updated_entities"] = [{"key": "e", **copy.deepcopy(current["entities"]["e"])}]
        self.assertTrue(self.run_audit(events, current)["ok"])

    def test_same_key_replacement(self):
        events, current = self.fixture()
        events[3].update(removed_entity_keys=["e"], changes=[],
                         added_entities=[{"key": "e", **copy.deepcopy(current["entities"]["e"])}])
        self.assertTrue(self.run_audit(events, current)["ok"])

    def test_unknown_navigation_target_detected(self):
        events, current = self.fixture()
        nav = {"queries": [{"source_key": "e", "target_key": "absent", "status": "reachable"}]}
        events[3]["navigation"] = nav
        current["navigation"] = nav
        self.assertFalse(self.run_audit(events, current)["ok"])

    def test_observation_gap_is_not_clean_coverage(self):
        events, current = self.fixture()
        events[3]["after_observation_gap"] = True
        result = self.run_audit(events, current)
        self.assertTrue(result["ok"])
        self.assertTrue(result["warnings"])

    def test_unresolved_attempt_reported(self):
        events, current = self.fixture()
        events[4] = {**events[4], "type": "checkpoint"}
        current["unresolved_action_count"] = 1
        result = self.run_audit(events, current)
        self.assertTrue(result["ok"], result)
        self.assertTrue(any("no reported outcome" in message for message in result["warnings"]))

    def test_active_session_flagged(self):
        events, current = self.fixture()
        events.pop()
        current.update(last_event_sequence=len(events), recording=True)
        result = self.run_audit(events, current)
        self.assertTrue(result["ok"], result)
        self.assertTrue(result["warnings"])

    def test_truncated_json_is_rejected(self):
        events, current = self.fixture()
        self.assertFalse(self.run_audit(events, current, '{"type":')["ok"])


if __name__ == "__main__":
    unittest.main()
