# Task-relevant initial puzzle scene graph

At PIE or packaged-game start, the project writes one immutable snapshot to
`Saved/AI/InitialGameState.json`.

Schema version 2 uses task-relevant scene subgraphs instead of dumping every
level actor. Decorative meshes, lights, sky domes, foliage, and unrelated actors
are excluded by default.

## Authoring a puzzle entity

Add `PuzzleContextComponent` to every actor that matters to solving a puzzle.
Configure:

- `EntityId`: stable planner-facing id, such as `door_01`;
- `PuzzleId`: subgraph id shared by one puzzle, such as `two_plate_door`;
- `Role`: agent, pressure plate, door, obstacle, goal, or interactable;
- `Affordances`: grounded actions such as `move_to`, `hold_switch`, or `interact`;
- `Relations`: semantic edges such as `plate_a --activates--> door_01`;
- `IncludeBounds`: whether the planner needs the actor's spatial bounds.

The player is exported automatically. For backward compatibility, actors with
the tags `AI`, `PressurePlate`, or `Obstacle` are placed in `DefaultPuzzle`.
`IgnoreInitialState` always excludes an actor. Trigger boxes and static meshes
are no longer included automatically.

## Example

```json
{
  "schema_version": 2,
  "representation": "task_relevant_scene_subgraphs",
  "puzzles": [
    {
      "id": "two_plate_door",
      "entities": [
        { "id": "plate_ai", "role": "pressure_plate", "affordances": ["hold_switch"] },
        { "id": "door_01", "role": "door", "affordances": [] }
      ],
      "relations": [
        { "subject": "plate_ai", "predicate": "activates", "object": "door_01" }
      ]
    }
  ]
}
```

## Research basis

- EmbodiedRAG (2024): retrieve task-relevant 3D scene subgraphs rather than
  passing the complete graph to the planner.
- FunGraph (2025): store functional, affordance-relevant interactive elements.
- SayPlan (2023): use hierarchical scene graphs and task-relevant semantic
  retrieval for scalable planning.

This project implements the authoring/export layer. Runtime retrieval and
dynamic state updates can be added later without replacing this entity-relation
model.

## Recommended editor workflow

### 1. Configure each reusable Blueprint once

Open a puzzle Blueprint such as `BP_PressurePlate` and choose **Add Component >
Puzzle Context**. Set its class defaults:

- `Role`: `PressurePlate`;
- `Affordances`: `move_to`, `hold_switch`;
- `Include Bounds`: enabled when geometry matters.

Do this once for each reusable class (`BP_AICompanion`, `BP_PuzzleDoor`,
`BP_PuzzleObstacle`, and so on). Every placed instance inherits these values.
Leave `EntityId` empty on the Blueprint default so each instance automatically
uses its unique Unreal actor name. Override it on an individual placed actor
only when a stable human-readable id is required.

### 2. Place one volume per puzzle

In **Place Actors**, search for `PuzzleContextVolume`, drag it into the level,
and resize its blue box to surround the puzzle area. Set `PuzzleId` to a stable
name such as `two_plate_door`.

The volume includes only actors that:

1. are inside its box (or listed in `Additional Actors`); and
2. have a `PuzzleContextComponent`, match `Auto Include Classes`, or use a
   supported legacy tag.

Sky domes, lights, foliage, and decorative meshes therefore remain excluded
even when they are spatially inside the volume.

### 3. Author puzzle relationships centrally

Select the volume and add entries to `Relations`. Assign `Subject`,
`Predicate`, and `Object`, for example:

- `BP_PlayerPlate_1`, `activates`, `BP_Door_1`;
- `BP_AIPlate_1`, `activates`, `BP_Door_1`;
- `BP_Door_1`, `blocks`, `BP_Goal_1`.

Use `Additional Actors` for a relevant actor outside the box and `Ignored
Actors` for a one-off exclusion. `Auto Include Classes` is a migration aid for
existing Blueprint classes that do not yet contain the component; such actors
are exported as `interactable` until a component supplies a more specific role.

### 4. Test

Press **Play**. The initial snapshot is written once to
`Saved/AI/InitialGameState.json`. Confirm that the selected `PuzzleId` appears
under `puzzles`, only intended Blueprint instances appear under `entities`, and
the volume-authored edges appear under `relations`.
