# Player-only location sharing volume

2026-11-12: `APlayerLocationSharingVolume` bounds the existing Puzzle Lab player-location exception.

## Editor setup

1. Build C++ and reopen the editor. Create an Actor Blueprint with parent `PlayerLocationSharingVolume`, named `BP_PlayerLocationSharingVolume`.
2. Place one in the level. Resize its `LocationSharingBounds` Box Extent to enclose both characters and the corridors between puzzle rooms. Keep `Enabled` checked.
3. Keep the existing room `PuzzleContextVolume` actors unchanged. Do not replace them with one large puzzle volume.
4. Restart the coordinator after updating main. With the characters in different puzzle rooms but inside the sharing box, ask the AI to approach the player.

The box uses actor origins, including Z, not overlap events. No collision or Level Blueprint wiring is required. Multiple boxes permit sharing when both characters are inside the same enabled box. Placed but disabled boxes deny the exception. No placed boxes preserves the previous level-wide exception.

## Data flow and limits

`PlayerLocationSharingVolume -> PuzzleLabAIBridge::PlayerPawn -> known_objects + move_to candidate -> coordinator/action model -> existing Unreal movement executor`.

Only the player identity, label, position, and existing role/provenance fields are disclosed. Other-room levers, conditions, room observations and memory boundaries remain unchanged. The scope marker remains `player_location_exception` for the existing v1 contract. This change does not enable continuous following: movement uses the position sampled at dispatch. NavMesh must connect the rooms; this volume does not create a path through closed doors.

Latest main already contains a level-wide player location exception. If an old session still cannot see the player, stale binaries/coordinator, a missing or invalid companion/controller, invalid observation samples or navigation can also be responsible. The volume alone is not proof of the reported runtime cause.

## Verification

Extended `Capstone.CausalDiscovery.PuzzleLabPlayerLocation` for enabled/disabled/outside/rotated-scaled sharing volumes and legacy behavior. Existing checks cover hidden room objects and movement target validity. Actual model selection and cross-room human play require editor testing.
