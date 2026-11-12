# Green platform shuttle update — 2026-11-12

Supersedes the Green ON=far/OFF=start behavior in RainbowEditorSetup and RainbowStagePlan. Purple/Blue behavior is unchanged.

- Green ON: repeatedly travel between the original position and HorizontalOffset.
- Green OFF: pause at the current position. ON resumes the previous direction.
- Endpoints never change when toggling. TravelSeconds is one-way duration; the full round trip is twice that.
- Power loss and collision retain the existing stop behavior. Restoring power resumes when the lever is ON.
- ResetMechanism restores the original start and outbound direction when the existing safety/input checks permit it.

Use the existing BP_GreenPlatform child of RainbowPuzzleMechanism. Set Effect Color=Green, Control Lever to the green Toggle lever, Horizontal Offset=(distance,0,0), Travel Seconds as desired. No Timeline/Blueprint movement logic is required. Rebuild C++ with the editor closed. Existing Blueprint Tick overrides that separately move the mesh must be inspected if present.

Updated native gameplay regression assertions for automatic reversal, pause, resume and repeated fixed endpoints. These assertions and live riding behavior have not been executed for this change. No build was run while the user was editing assets.
