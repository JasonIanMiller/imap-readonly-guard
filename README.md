# imap-readonly-guard

Lets Claude Desktop read a mailbox without being able to change it or send mail.

This is a patch and a Windows launcher for
[imap-mcp](https://github.com/jonathanhowell/imap-mcp), an email server for AI
assistants by Jonathan Howell. You download his server, apply the patch, and start it
through the launcher.

**Credit.** The patch and launcher: Designed and directed by Jason Miller. Built with
Claude Code. The server itself is Jonathan Howell's work and isn't included here.

## What it adds

**The patch**

- **A read-only guard on the connection.** Only IMAP commands on a short allowed list,
  such as log in, search, and fetch, can be sent. Anything else, such as store, move,
  delete, or append, is refused before it leaves your PC. Every mailbox is opened in
  IMAP's read-only mode.
- **No write tools.** The original's two tools for setting and clearing message keywords
  are removed.
- **Argument checks.** Malformed message numbers, and text with hidden control
  characters, are rejected before they reach the mail server.
- **Three bug fixes:**
  - A rejected password was tried again about every 90 seconds.
  - The server answered nothing while the mail host was unreachable.
  - If the mail host hung up before login, the server logged in twice and could crash.
- **A clean exit.** The server stops when Claude Desktop closes the connection.

**The launcher**

- Keeps your password in Windows Credential Manager, not in a settings file.
- Refuses to start if the IMAP library isn't the version that was reviewed (1.4.0).
- Refuses to start if mail-sending code is back in the server's folder.

## What you need

- Windows, with [Git](https://git-scm.com) and [Node.js](https://nodejs.org). It was
  tested with Node 26.12.1 only.
- Claude Desktop.
- A mailbox that allows IMAP with a password on port 993. Some providers need an app
  password, and Microsoft accounts don't work. See the
  [original project's notes](https://github.com/jonathanhowell/imap-mcp#provider-compatibility).

## Set up

Open PowerShell in this folder.

**1. Download the server and apply the patch.**

```powershell
git clone https://github.com/jonathanhowell/imap-mcp.git
cd imap-mcp
git checkout 0d4538bc4c6ab48286dfe5ef4599d6927d15aa2b
git apply ..\patches\imap-mcp-readonly.patch
```

Use that exact commit. The patch was written for it.

**2. Build it.**

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run build
npm.cmd prune --omit=dev --ignore-scripts
```

**3. Remove the mail-sending code.** The IMAP library brings in a mail-sending library.
This keeps the four harmless files the IMAP library needs and deletes the rest. The
launcher won't start until it's done. Do it again after any `npm ci` or `npm install`.

```powershell
& {
  $ErrorActionPreference = 'Stop'
  $folder = (Resolve-Path .\node_modules\nodemailer).Path
  $keep = 'package.json', 'LICENSE', 'lib\errors.js', 'lib\smtp-connection\http-proxy-client.js'
  Get-ChildItem $folder -Recurse -File |
    Where-Object { $keep -notcontains $_.FullName.Substring($folder.Length + 1) } |
    Remove-Item
}
cd ..
```

**4. Add your mailbox.** This makes your own copy of the example settings and opens it.
It replaces any settings already there, so run it only the first time.

```powershell
mkdir -Force "$HOME\.config\imap-readonly-guard" | Out-Null
copy config.example.yaml "$HOME\.config\imap-readonly-guard\config.yaml"
notepad "$HOME\.config\imap-readonly-guard\config.yaml"
```

**5. Store your password.** It asks for your user name and password. The password is
hidden as you type.

```powershell
powershell -ExecutionPolicy Bypass -File launcher\set-credential.ps1
```

**6. Add it to Claude Desktop.** Quit Claude Desktop from its tray icon and close any
Claude Code session first, then run:

```powershell
node launcher\add-desktop-entry.cjs
```

It backs up Claude's settings file, adds one entry, and changes nothing else. If it can't
find the file, open **Settings > Developer > Edit Config** in Claude Desktop to see where
it is, and add that path to the end of the command, in quotes.

It won't edit a file that already lists other servers. In that case, add this inside
`mcpServers` yourself, with your own paths:

```json
"imap-readonly-guard": {
  "command": "C:\\Program Files\\nodejs\\node.exe",
  "args": ["C:\\path\\to\\imap-readonly-guard\\launcher\\launcher.mjs"],
  "env": { "IMAP_MCP_CONFIG": "C:\\Users\\you\\.config\\imap-readonly-guard\\config.yaml" }
}
```

Start Claude Desktop and ask it to list your mail accounts.

## Limits

- Any program running under your Windows account can read the stored password.
- The guard protects the mailbox. It doesn't stop a malicious email from trying to
  mislead Claude, or limit what Claude's other tools can do.
- The launcher handles one mailbox password.
- After a rejected password, the server stops trying. Run step 5 again, then restart
  Claude Desktop.
- The patch is for the June 14, 2026 version of imap-mcp (0.1.0). It doesn't fit version
  0.3.0, released in December 2026.

## What was tested

On December 23, 2026, on Windows 11 with Node 26.12.1:

- **This folder's tests**, which use a fake server and made-up passwords.
- **The original project's tests with the patch applied:** all 326 pass with the clock
  set to UTC. In a US time zone, two date tests fail, with or without the patch.
- **Steps 1 to 3**, and starting the patched server through the launcher with a made-up
  password and no mail host. It listed eight tools, none of which write.

**Not tested with this public copy:** a real mailbox, storing or reading a real password,
and Claude Desktop itself.

Run this folder's tests with:

```powershell
node --test
```

If you already did step 1, use `node --test tests\*.test.mjs` so it skips the server's own
tests.

Patch SHA-256: `c2f323a9a3e978704ae018681013e2382e4dc2ad704247a32e9d74875f0e6830`

## Remove it

1. Quit Claude Desktop and delete the `imap-readonly-guard` entry from its settings file.
2. In Windows Credential Manager, under **Windows Credentials**, delete
   `imap-readonly-guard`.
3. Delete this folder and `.config\imap-readonly-guard` in your user folder.

## License

MIT. See [LICENSE](LICENSE). The patch contains parts of imap-mcp, which is
Copyright (c) 2026 Jonathan Howell and also MIT. See
[LICENSE-imap-mcp.txt](LICENSE-imap-mcp.txt).
