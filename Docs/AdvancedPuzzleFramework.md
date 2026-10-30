# Blueprint-oriented cooperative puzzle framework

The framework extends the existing project without modifying its original puzzle classes.
`UAdvancedPuzzleContextComponent` derives from `UPuzzleContextComponent`, so existing
`PuzzleContextVolume`, actor audit, and initial-state export code continues to recognize it.

## Blueprint setup

Add **Advanced Puzzle Context** to every interactive Blueprint. Do not add the old and
new context components together.

Configure the inherited fields (`EntityId`, `PuzzleId`, `Role`, `Affordances`, `Relations`)
as before, then configure:

- `EntityKind`: a detailed type such as `pressure_plate`, `door`, `elevator`, or `carryable`;
- `InitialState`: typed key/value state such as `pressed=false` or `open=false`;
- `Interactions`: action name, activation mode, preconditions, and effects;
- `Objectives`: named completion conditions.

For a pressure plate, call `Set Bool State(pressed, true, OtherActor)` on overlap begin and
`Set Bool State(pressed, false, OtherActor)` on overlap end. Bind `On State Changed` on a
door, elevator, light, or animation Blueprint to update its visuals and collision.

`Apply Interaction` is optional. It validates the declared preconditions and applies all
declared effects. A Blueprint may instead perform custom animation first and call the state
setters itself.

## Output

Play automatically writes:

- `Saved/AI/InitialGameState.json`: the existing compatible scene snapshot;
- `Saved/AI/PuzzleDefinition.json`: extended causal definitions for planning;
- `Saved/AI/PuzzleEvents.jsonl`: one runtime state transition per line for evaluation.

Recommended state keys are `pressed`, `open`, `powered`, `occupied`, `locked`, `active`,
`height`, `carried_by`, and `completed`. Keep names stable across Blueprints so different
puzzles can share training and evaluation code.
