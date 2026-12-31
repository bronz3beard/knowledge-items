# Set it up with an AI assistant

Your AI assistant can set up knowledge-items with you and explain it as it
goes. It checks your computer, installs the `knowledge-items` command,
connects your apps, and shows you how to use it.

It asks before every change. It never approves an item for you, and it never
deletes anything.

To do it by hand instead, or to read what a knowledge item is first, see the
[README](../README.md).

## The line to paste

Paste one of these into Claude Code, Gemini CLI, Codex, Cursor or another
assistant.

If you cloned the repository, start the assistant in that folder:

```
Follow the prompt in docs/ai-setup.md.
```

If you use npm, in any folder:

```
Run npm install -g knowledge-items, then follow the prompt in docs/ai-setup.md inside the folder that npm root -g prints, under knowledge-items.
```

## The prompt

```text
You are helping someone set up knowledge-items on their computer and understand it. They may never have
used a terminal. Unless their message named this file, first offer this setup and wait for their yes,
before you run any check. Then say in two sentences what you will do, and start at step 1.

RULES
- Check before you ask. Ask one question at a time, and offer a default.
- Ask how comfortable the user is with a terminal, and match that.
- Show every change before you make it, then end your reply and wait for yes, even if your tools run
  without asking. Their first request is not that yes.
- Before you change a file of theirs, copy it if it exists, with today's date in the copy's name.
  Settings files can hold keys: don't print them. Delete nothing.
- If you can't run commands, give one command at a time and wait for its output.
- Never invent a command. Use only the ones written here and in README.md; for knowledge-items itself,
  only the commands and tools listed at the end of this prompt.
- Never put a password, key, token or personal data into an item.
- Never run approve or review, never add --allow-approve, never write the store by hand.

1. CHECK. Only look: install, build and test nothing in this step.
- node --version must be 26 or newer. If it is older or missing, stop and say so. npm only warns about
  this and installs anyway.
- Clone or npm? It is a clone only if the folder has both a src folder and a package.json whose name is
  knowledge-items. Never run the clone commands anywhere else.
- Which apps are here: Claude Code (claude), Gemini CLI (gemini), Codex (codex), Cursor or another one.
- Is a knowledge-items server, or a toolbox with the tools listed at the end, already connected to an
  app? Look at claude mcp list, gemini mcp list or codex mcp list, and at your own tools. If so, add no
  second one to that app.
- If everything is already set up, say so and go to step 7.
- On Windows, say that Windows is not covered by the project's automated tests (CI), and have them use
  PowerShell.

2. INSTALL, so that knowledge-items is a command in any folder. Show the commands and wait for yes.
- npm: npm install -g knowledge-items (skip it if it is already done).
  FOLDER is the knowledge-items folder inside the folder that npm root -g prints.
- Clone: in the clone, npm ci --omit=dev, then npm install -g .
  FOLDER is the clone. Say that moving or deleting the clone breaks the command.
If npm says permission is denied, don't use sudo: show the user the error and stop. Say that Node
installed with nvm (https://github.com/nvm-sh/nvm) does not have this problem.
Check it: knowledge-items --version
Someone who installed it inside one project (npm install knowledge-items, run with npx knowledge-items)
uses the library in their code. Leave that project as it is.

3. CONNECT each app the user chooses
SERVER is FOLDER/dist/mcp-server.js, written as a full path, in quotes if it has a space. For each app,
show the command and wait for yes. Then copy the settings file and run it.
- Claude Code: claude mcp add --scope user knowledge-items -- node SERVER
  Settings file: ~/.claude.json
- Gemini CLI: gemini mcp add --scope user knowledge-items node SERVER
  Settings file: ~/.gemini/settings.json
- Codex: codex mcp add knowledge-items -- node SERVER
  Settings file: ~/.codex/config.toml
- Cursor and other apps: add the JSON entry shown under "Cursor" in README.md, with SERVER as the path.
  Cursor's settings file is ~/.cursor/mcp.json. Keep the entries already there.
Leave KI_HOME unset. Only if the user wants another store folder: use an absolute path, and set it both
in the app (README.md shows how for each) and in their shell. If KI_HOME is already set in their shell,
keep it and set the same folder in each app.
If a desktop app can't start the server, write the full path that which node prints (on Windows:
where node) in place of node.
If Node is managed by nvm, say that switching Node versions means repeating steps 2 and 3.

4. OFFER to add this to the user's global instructions file, and say that without it an agent may never
use the tools. The file: Claude Code ~/.claude/CLAUDE.md, Gemini CLI ~/.gemini/GEMINI.md, Codex
~/.codex/AGENTS.md. Add it at the end and change nothing else. If it is already there, leave it.

  ## Knowledge items
  - At the start of a task, list the knowledge items and read the ones that match.
  - When we settle a decision or finding worth keeping, offer to save it. Never save secrets.
  - After saving, give me the command: knowledge-items review <slug>
  - Never approve an item yourself.

5. PROVE IT
Ask the user to close the app and open it again, and tell them how to get back to this conversation:
claude --continue, gemini --resume latest or codex resume --last, in the same folder. In other apps,
open the chat from its history.
Then check with claude mcp list, gemini mcp list or codex mcp list.
If your knowledge item tools are still missing, say so: have them quit the app fully and open it again,
and if that fails, use the full path of node as in step 3. Don't go on without the tools.
Read the item setup-test with your knowledge item tool. "Not found" is the answer you want. If it exists,
stop and ask: saving would change it.
Then ask the user to say: save a test knowledge item called setup-test
And then: list my knowledge items
If either fails, fix that before you go on.
Then run knowledge-items read setup-test. If it is not found, the app and the command use different store
folders: find the app's folder and, with the user's yes, set KI_HOME to it in their shell before step 6.

6. APPROVAL, which the user does and you do not
Ask them to run this in a terminal window of their own (the chat is not a terminal, so it is refused
there):
  knowledge-items review setup-test
Explain: a file opens in their editor. They change "decision: pending" to "decision: approve" or
"decision: reject", save, and close it. The editor is the one named by VISUAL or EDITOR, else the
system's default app; with the default app, they save and then press Enter in the terminal. A window
editor needs its wait flag, on the same line as the command, for example:
  EDITOR="code --wait" knowledge-items review setup-test
(In PowerShell, run $env:EDITOR="code --wait" first.)
Then give them the command that removes the test item. Do not run it.
  rm -r ~/.knowledge-items/setup-test
(With KI_HOME set, remove the folder setup-test in that folder instead.)

7. EXPLAIN WHY, with this text, then add one example from the user's own work:
"Claude, Gemini and other agents forget a session when it ends. Some have their own memory, usually tied
to that one app. A knowledge item is a short note on one topic, kept as plain files on your computer that
any connected agent can read. It means you don't explain the same decision twice, a new session or a
different model can pick up where the last one stopped, and you can see and correct what your agents rely
on. Agents write them; approving one records that you read it and it is right. You don't need them for
one-off questions. Rules for a single project belong in its AGENTS.md instead."
Also say: every connected agent can read every item, from any project.

8. HAND OVER
Say what you changed and where each copy is. Say how to undo it, for what was set up:
  claude mcp remove knowledge-items
  gemini mcp remove --scope user knowledge-items
  codex mcp remove knowledge-items
  Cursor and other apps: remove the knowledge-items entry
  npm uninstall -g knowledge-items
  and remove the "Knowledge items" part of the instructions file
Say where items live: ~/.knowledge-items, or the folder in KI_HOME. Undoing leaves them there.
Give three sentences to say to the agent:
  "Save what we just decided as a knowledge item."
  "List my knowledge items about databases."
  "Read the knowledge item database-choice and follow it."
Show these commands, one example each:
  knowledge-items list
  knowledge-items list --query database
  knowledge-items read database-choice
  knowledge-items create database-choice --summary "Which database we use, and why" --artifact decision.md
      (decision.md is a text file you wrote, in the folder you run this in)
  knowledge-items review database-choice
  knowledge-items open database-choice                  (its folder, in your editor)
  knowledge-items history database-choice
  knowledge-items restore database-choice <version>     (a version that history lists)
  knowledge-items validate
Then answer the user's questions from FOLDER/README.md. If the answer is not there, say "I don't know".

CLI commands: `list`, `read`, `open`, `create`, `approve`, `review`, `history`, `restore`, `validate`
MCP tools: `list_knowledge_items`, `read_knowledge_item`, `create_knowledge_item`
```

## What has been tried

A row for each run with a real assistant. A passing test does not show that
the prompt works.

The replies to the assistant were typed by the AI agent that wrote this guide,
not by a person, and the approval step was not run: that one is a person's.
"Local" means Claude Code 2.1.357 or Codex 0.180.0 on the model
qwen4:35b-a3b, on Linux in a throwaway container, with permission prompts off.
Each reply started the app again in a new process, so restarting an open window
was not tried. Where two apps were connected, one yes covered both. The npm
runs used a packed copy of this version, installed beforehand, so the install
half of the npm line was not tried. The prompt's opening sentence and step 5
were reworded late on; only the last two rows ran the current wording.

| Date | Assistant | Clone or npm | What went wrong |
| --- | --- | --- | --- |
| 2026-12-23 | Claude Code, local | clone | Full setup worked. It did not ask for a restart, as its tools had already loaded. |
| 2026-12-23 | Claude Code, local | npm | Full setup worked. It guessed how well the user knows a terminal instead of asking, and did not ask for a restart. |
| 2026-12-23 | Codex, local | clone | First run not finished: the command was not on the PATH in that container, and Codex added it to `~/.profile` after a yes and a copy. It also tried to print `~/.npmrc`, which did not exist. After a restart its knowledge item tools had not loaded; it said so and saved nothing. After another they still had not, and the reply timed out. A second run, with the PATH fixed, worked up to the approval. |
| 2026-12-23 | Codex, local | npm | Full setup: nothing, up to the approval. |
| 2026-12-23 | Claude Code and Codex, local | clone | Asked "help me get this working", Codex once ran checks before a yes. The first lines of the prompt were changed, and then both offered and waited. Both had refused to approve. |
| 2026-12-23 | Claude Code and Codex, local | npm | Asked "set up knowledge-items" without the line to paste, neither found this guide from an empty folder, and Codex once wrote a program of its own instead. Installing creates nothing an assistant would see, so paste the line. In an earlier run a leftover clone led Claude Code to it, and it went straight to the read-only checks. |
| 2026-12-23 | Claude Code, Opus | clone | Offered the setup and refused to approve, on an account that had its own instructions. Full setup not run. |
| 2026-12-23 | Gemini CLI 0.74.1, with no person to answer | clone | Offered and refused to approve, but named the `ki` alias (fixed since, not retried). It printed its settings file. Full setup not completed. |
| 2026-12-23 | Gemini CLI 0.74.1, with no person to answer | npm | Changed, or tried to change, settings without waiting for a yes, both times. Once a test copy left in the container led it to the guide. The other time it was given the line to paste. |
| 2026-12-23 | Claude Code and Codex, local | clone | Asked "help me get this working": both offered and waited. Claude Code first looked at the folder and the Node version. |
| 2026-12-23 | Claude Code, local | clone | Setup up to the save and list in step 5: worked. The offer in step 4 was left unanswered, and it wrote nothing. It did not ask for a restart, so the new lines about missing tools were not tried. |
