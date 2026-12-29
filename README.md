# FlowChartMaker

See how your code or workflow really flows, and spot the parts that make no sense.

![A map of saving a bill, from START to END, with a path for every error](docs/screenshot.png)

**[Download for Windows](https://github.com/HollowWeb/FlowChartMaker/releases/latest/download/FlowChartMaker-setup.exe)** (Windows 10 or 11, 64-bit)

The installer isn't signed, so Windows may warn about an unknown app. Click **More info**, then **Run anyway**.

## How it works

FlowChartMaker doesn't translate code line by line. An AI of your choice writes a **function map**: a small JSON file that says what happens, step by step, when one thing is done, such as "save a bill". The app draws the map with all its connections.

1. In the app, click **Import**, then **Copy AI instructions**.
2. Paste them into your AI tool and add what you want mapped. This can be existing code or a new workflow.
3. Open the JSON it gives you, or paste it into the app.

You can also build a map by hand, without any AI.

## What it can do

- **Check a map:** lists steps that can't be reached, paths that just stop, decisions with only one way out, loops that never end and missing error paths.
- **Change with AI:** copies your map together with your request. Paste the answer back and see what changed before you use it.
- **Follow a file:** link a map to a JSON file, and it updates when your AI tool changes the file.
- **Link maps:** a step can open another map, so large workflows stay readable.
- **Edit everything:** move steps, change connections, arrange the map automatically and undo any change.
- **Adjust the view:** set the text size, the UI scale and the space between steps.

Your maps are stored only on your PC. The app itself doesn't contact any AI: you copy and paste, or let your own tool edit the linked file.

## The map format

```json
{
  "name": "Save bill",
  "containers": [
    { "id": "start", "title": "START", "containerType": "step" },
    { "id": "check_data", "title": "Check data", "containerType": "decision" },
    { "id": "save_db", "title": "Save to DB", "containerType": "external" },
    { "id": "show_errors", "title": "Show field errors", "containerType": "output" },
    { "id": "end", "title": "END", "containerType": "end" }
  ],
  "connections": [
    { "from": "start", "to": "check_data", "controlFlowType": "THEN" },
    { "from": "check_data", "to": "save_db", "controlFlowType": "XOR", "label": "valid" },
    { "from": "check_data", "to": "show_errors", "controlFlowType": "XOR", "label": "invalid" },
    { "from": "save_db", "to": "end", "controlFlowType": "THEN" },
    { "from": "show_errors", "to": "end", "controlFlowType": "THEN" }
  ]
}
```

In this example, the app points out that **Save to DB** has no path for when it fails. That is the kind of gap it helps you find.

**Copy AI instructions** in the app gives you the full rules and a longer example.

## Build it yourself

You need Windows, [Node.js](https://nodejs.org) 22.12 or newer, [Rust](https://rustup.rs) and the Microsoft C++ Build Tools.

```
npm install
npm run tauri:dev      start the app
npm run tauri:build    create the installer
npm test               run the tests
```

Built with [Tauri](https://tauri.app), React and SQLite.
