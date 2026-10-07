# Companion AI architecture diagrams

Method: built-in image_gen (not CLI).

Reference: user-provided academic architecture figure. The reference is used for style and layout only.

These are proposed architectures, not measured implementations. Voice: GPT-Live fixed. Decision backends: remote LLM, local Gemma, or remote TypeSafe Jev. Basic rules and observed facts are provided in all variants; game-specific authored guidance is excluded only in A.

## 01-remote-llm: A. 원격 LLM + 사전정보 X

```text
Use case: infographic-diagram.
Asset type: a publication-quality academic architecture figure for a Korean university game-AI project.
Input image 1 is ONLY a style and layout reference, not the architecture to copy. Create a NEW diagram with the content specified here. Match its paper-figure aesthetic: white canvas, dark forest-green outer frame and title separator, light pastel-green upper compartment, pastel-blue lower compartment, pale gold right-side executor, restrained thin colored strokes, black serif bold headings, crisp sans-serif secondary labels, flat document/brain/controller/database icons. Absolutely not a web dashboard, 3D rendering, or decorative poster. Landscape 3:2, high resolution with extremely readable text.

COMMON LAYOUT FOR ALL THREE VARIANTS:
A centered two-line title band at top: exact main title "Real-time Human–AI Game Companion", then the exact variant subtitle supplied below. Main figure beneath.
Far left: a small headset-wearing human icon, label "Player", bidirectional voice connection to the upper green compartment.
Upper middle: rounded pastel-green compartment titled "Voice Layer (Fixed)". Three clearly spaced elements in a left-to-right row: document icon "Dialogue Context" (small sublabel "Conversation + AI Memory"), red brain/microphone icon "GPT-Live", speech-bubble icon "Voice Reply". Arrows indicate context to GPT-Live and GPT-Live to Voice Reply; the reply connects back to Player. Under GPT-Live, an output labeled "Client Delegation" routes down to the input of the blue compartment. GPT-Live is the conversational audio interface, NOT the planner. Do NOT label this compartment Slow Mind.
Lower middle: rounded pastel-blue compartment titled "Fast Mind". The main pipeline is specified per variant below. Green handoff arrow enters the first input block of this pipeline. A small caption between the compartments says "Voice and decision work run in parallel".
On the right, beside the blue compartment: a tall pale-gold compartment titled "Executor (Unreal)". Vertically arrange "Skill Library" (database icon), "Reactive Controller" (gear icon), "Atomic Actions" (simple movement/interact icons), "Execution Result" (small success/failure check symbols). Connect them downward. The Fast Mind's Macro Action output enters the Reactive Controller. These are high-level skills and native game execution, not console commands.
Below the blue compartment and executor, draw one thin gray feedback route from Execution Result through a small "Observation Gate" block and then "AI Memory". Route this filtered feedback back to Dialogue Context AND the blue input context. Label the feedback "Observed results only". This represents actual successful OR failed execution results, not presumed success.
A clean dashed return from the Fast Mind's validation/decision-logic block to the upper voice compartment is labeled "Need information → Ask". Do not execute uncertain or invalid actions.
Small footer, exact text: "Conceptual architecture · Latency and cost not measured".
Use a very small legend "Hidden facts are not provided to either model". Do not invent numerical metrics or performance charts.

STRICT CONSTRAINTS:
Make modules and arrows unambiguous, no crossed labels, no clipped text, no repeated accidental words. Every icon has a readable label. Keep all given spellings exact, including GPT-Live and Jev. Korean subtitle must be typeset correctly. Leave generous whitespace, maintain the hierarchy and align the compartment boundaries. Do not copy GPT-3.5, Llama2, "~3s", "~0.5s", onion examples, Slow Mind, or any performance claims from the reference. Use brain icons as abstract symbols only, not logos.

VARIANT A:
Exact subtitle: "A. 원격 LLM + 사전정보 X".
Inside Fast Mind, left-to-right:
1. document icon "Task Context", with tiny sublabel "Goal + observations + history"
2. red brain icon "Remote LLM", sublabel "Plan next step"
3. blue filter icon "Action Filter", sublabel "Validate + check freshness"
4. blue controller icon "Macro Action".
Use arrows 1 → 2 → 3 → 4. Above Task Context include a small input box "Basic Rules + Available Skills" pointing into Task Context. Under this input write "No game-specific walkthrough". This variant still receives game observations, basic rules and action definitions; it does not receive an authored walkthrough or hidden answer. The fallback Need information → Ask originates at Action Filter.
```

## 02-local-gemma: B. 로컬 LLM + 사전정보 O

```text
Use case: infographic-diagram.
Asset type: a publication-quality academic architecture figure for a Korean university game-AI project.
Input image 1 is ONLY a style and layout reference, not the architecture to copy. Create a NEW diagram with the content specified here. Match its paper-figure aesthetic: white canvas, dark forest-green outer frame and title separator, light pastel-green upper compartment, pastel-blue lower compartment, pale gold right-side executor, restrained thin colored strokes, black serif bold headings, crisp sans-serif secondary labels, flat document/brain/controller/database icons. Absolutely not a web dashboard, 3D rendering, or decorative poster. Landscape 3:2, high resolution with extremely readable text.

COMMON LAYOUT FOR ALL THREE VARIANTS:
A centered two-line title band at top: exact main title "Real-time Human–AI Game Companion", then the exact variant subtitle supplied below. Main figure beneath.
Far left: a small headset-wearing human icon, label "Player", bidirectional voice connection to the upper green compartment.
Upper middle: rounded pastel-green compartment titled "Voice Layer (Fixed)". Three clearly spaced elements in a left-to-right row: document icon "Dialogue Context" (small sublabel "Conversation + AI Memory"), red brain/microphone icon "GPT-Live", speech-bubble icon "Voice Reply". Arrows indicate context to GPT-Live and GPT-Live to Voice Reply; the reply connects back to Player. Under GPT-Live, an output labeled "Client Delegation" routes down to the input of the blue compartment. GPT-Live is the conversational audio interface, NOT the planner. Do NOT label this compartment Slow Mind.
Lower middle: rounded pastel-blue compartment titled "Fast Mind". The main pipeline is specified per variant below. Green handoff arrow enters the first input block of this pipeline. A small caption between the compartments says "Voice and decision work run in parallel".
On the right, beside the blue compartment: a tall pale-gold compartment titled "Executor (Unreal)". Vertically arrange "Skill Library" (database icon), "Reactive Controller" (gear icon), "Atomic Actions" (simple movement/interact icons), "Execution Result" (small success/failure check symbols). Connect them downward. The Fast Mind's Macro Action output enters the Reactive Controller. These are high-level skills and native game execution, not console commands.
Below the blue compartment and executor, draw one thin gray feedback route from Execution Result through a small "Observation Gate" block and then "AI Memory". Route this filtered feedback back to Dialogue Context AND the blue input context. Label the feedback "Observed results only". This represents actual successful OR failed execution results, not presumed success.
A clean dashed return from the Fast Mind's validation/decision-logic block to the upper voice compartment is labeled "Need information → Ask". Do not execute uncertain or invalid actions.
Small footer, exact text: "Conceptual architecture · Latency and cost not measured".
Use a very small legend "Hidden facts are not provided to either model". Do not invent numerical metrics or performance charts.

STRICT CONSTRAINTS:
Make modules and arrows unambiguous, no crossed labels, no clipped text, no repeated accidental words. Every icon has a readable label. Keep all given spellings exact, including GPT-Live and Jev. Korean subtitle must be typeset correctly. Leave generous whitespace, maintain the hierarchy and align the compartment boundaries. Do not copy GPT-3.5, Llama2, "~3s", "~0.5s", onion examples, Slow Mind, or any performance claims from the reference. Use brain icons as abstract symbols only, not logos.

VARIANT B:
Exact subtitle: "B. 로컬 LLM + 사전정보 O".
Inside Fast Mind, left-to-right:
1. document icon "Context Builder", small sublabel "Goal + observations + history"
2. red brain icon "Local LLM", with model label "Gemma" and small sublabel "Short action output"
3. blue filter icon "Action Filter", sublabel "Validate + check freshness"
4. blue controller icon "Macro Action".
Use arrows 1 → 2 → 3 → 4. Above Context Builder add a small database input "Authored Knowledge" flowing through a compact "Knowledge Gate" into Context Builder. Under Knowledge Gate label "Unlocked by discovery". The authored knowledge contains rules and tactics, not revealed future answers. The fallback Need information → Ask originates at Action Filter. Do not claim that all Gemma models cannot reason, or put any latency claim on the figure.
```

## 03-jev: C. Jev + 사전정보 O

```text
Use case: infographic-diagram.
Asset type: a publication-quality academic architecture figure for a Korean university game-AI project.
Input image 1 is ONLY a style and layout reference, not the architecture to copy. Create a NEW diagram with the content specified here. Match its paper-figure aesthetic: white canvas, dark forest-green outer frame and title separator, light pastel-green upper compartment, pastel-blue lower compartment, pale gold right-side executor, restrained thin colored strokes, black serif bold headings, crisp sans-serif secondary labels, flat document/brain/controller/database icons. Absolutely not a web dashboard, 3D rendering, or decorative poster. Landscape 3:2, high resolution with extremely readable text.

COMMON LAYOUT FOR ALL THREE VARIANTS:
A centered two-line title band at top: exact main title "Real-time Human–AI Game Companion", then the exact variant subtitle supplied below. Main figure beneath.
Far left: a small headset-wearing human icon, label "Player", bidirectional voice connection to the upper green compartment.
Upper middle: rounded pastel-green compartment titled "Voice Layer (Fixed)". Three clearly spaced elements in a left-to-right row: document icon "Dialogue Context" (small sublabel "Conversation + AI Memory"), red brain/microphone icon "GPT-Live", speech-bubble icon "Voice Reply". Arrows indicate context to GPT-Live and GPT-Live to Voice Reply; the reply connects back to Player. Under GPT-Live, an output labeled "Client Delegation" routes down to the input of the blue compartment. GPT-Live is the conversational audio interface, NOT the planner. Do NOT label this compartment Slow Mind.
Lower middle: rounded pastel-blue compartment titled "Fast Mind". The main pipeline is specified per variant below. Green handoff arrow enters the first input block of this pipeline. A small caption between the compartments says "Voice and decision work run in parallel".
On the right, beside the blue compartment: a tall pale-gold compartment titled "Executor (Unreal)". Vertically arrange "Skill Library" (database icon), "Reactive Controller" (gear icon), "Atomic Actions" (simple movement/interact icons), "Execution Result" (small success/failure check symbols). Connect them downward. The Fast Mind's Macro Action output enters the Reactive Controller. These are high-level skills and native game execution, not console commands.
Below the blue compartment and executor, draw one thin gray feedback route from Execution Result through a small "Observation Gate" block and then "AI Memory". Route this filtered feedback back to Dialogue Context AND the blue input context. Label the feedback "Observed results only". This represents actual successful OR failed execution results, not presumed success.
A clean dashed return from the Fast Mind's validation/decision-logic block to the upper voice compartment is labeled "Need information → Ask". Do not execute uncertain or invalid actions.
Small footer, exact text: "Conceptual architecture · Latency and cost not measured".
Use a very small legend "Hidden facts are not provided to either model". Do not invent numerical metrics or performance charts.

STRICT CONSTRAINTS:
Make modules and arrows unambiguous, no crossed labels, no clipped text, no repeated accidental words. Every icon has a readable label. Keep all given spellings exact, including GPT-Live and Jev. Korean subtitle must be typeset correctly. Leave generous whitespace, maintain the hierarchy and align the compartment boundaries. Do not copy GPT-3.5, Llama2, "~3s", "~0.5s", onion examples, Slow Mind, or any performance claims from the reference. Use brain icons as abstract symbols only, not logos.

VARIANT C:
Exact subtitle: "C. Jev + 사전정보 O".
Inside Fast Mind, left-to-right:
1. document/code icon "State + Questions", small sublabel "Goal + observations + history"
2. red decision-model/brain icon "Jev API", sublabel "Noul · Choice · Score"
3. blue branching/filter icon "Decision Logic", sublabel "Combine + validate"
4. blue controller icon "Macro Action".
Use arrows 1 → 2 → 3 → 4. Label the arrow from Jev API to Decision Logic "Probabilities".
Above State + Questions put two compact input blocks "Unlocked Knowledge" and "Action Candidates" feeding that input. Below Action Candidates a tiny sublabel "Include ask / observe / wait".
Jev is a REMOTE pretrained structured judgment API, not a local model, not a text generator, and NOT a policy network that we must train ourselves. Code defines narrow questions and candidates, combines the returned judgments, and executes the permitted skill. The fallback Need information → Ask originates at Decision Logic. No training phase and no invented long-form Jev reply.
```
