// Purser Terminal's cheat-sheet (its menu's "Commands cheat-sheet"; the terminal itself is purser-terminal, VTE). The
// commands Purser already documents, each read-only, each one Copy away, with where it is documented; the system
// terminal (Purser Terminal) opened through the registry's terminal.open, in
// your home or in the repository; and the purser-* programs this machine has (stack.commands, read-only).
//   - Nothing here runs a command: a command is copied to the clipboard, or selected for Ctrl+C when the window has no
//     clipboard; a terminal is opened for you and you type there.
//   - Every text is set with textContent (h's text): a program's name from the machine is data, never markup.
/* global window, document */
"use strict";
(function () {
  /** The commands Purser documents, read-only. Each names where it is documented (the test checks it is there). */
  var COMMANDS = [
    { cmd: "purser status", what: "The guard, the vault, the N1 link and the approvals waiting, as the top bar's indicator has them.", doc: "appliance/INSTALL.md", group: "Purser" },
    { cmd: "purser doctor", what: "Checks every Purser unit, socket, credential and folder; says what is wrong in plain words and the fix.", doc: "appliance/workstation/ROADMAP.md", group: "Purser" },
    { cmd: "purser vault", what: "The vault's state: ready, measured, the requests it holds.", doc: "appliance/INSTALL.md", group: "Purser" },
    { cmd: "run0 bootc status", what: "Which signed image is booted, which is staged and which is kept for the rollback. run0 asks for the administrator.", doc: "appliance/workstation/src/doctor.ts", group: "The image" },
    { cmd: "systemctl --user status purser-desk", what: "Whether purser-desk, which serves these apps, is running, and its last lines.", doc: "appliance/workstation/src/cli.ts", group: "Services" },
  ];

  function mount(box, k) {
    var h = k.h, ui = k.ui, act = k.act, call = k.call, peek = k.peek, toast = k.toast || function () {};

    function copy(text, el) {
      var nav = window.navigator, sel = function () { try { var s = window.getSelection(), r = document.createRange(); r.selectNodeContents(el); s.removeAllRanges(); s.addRange(r); } catch (e) { void e; } toast("Selected: press Ctrl+C to copy", ""); };
      if (nav && nav.clipboard && nav.clipboard.writeText) nav.clipboard.writeText(text).then(function () { toast("Copied: " + text, "ok"); }, sel);
      else sel();
    }

    // ---- the system terminal ----------------------------------------------------------------------------------------
    var open = h("section", { cls: "sc-card tm-open" }, h("div", { cls: "sc-h", text: "SYSTEM TERMINAL" }));
    var row = h("div", { cls: "row tm-btns" });
    var home = act("call.terminal.open", function () { call("terminal.open", { where: "home" }); }, { label: "Open in your home", primary: true });
    var repo = act("call.terminal.open", function () { call("terminal.open", { where: "repo" }); }, { label: "Open in the repository" });
    if (home) row.appendChild(home);
    if (repo) row.appendChild(repo);
    open.appendChild(row);
    open.appendChild(h("p", { cls: "faint", text: home ? "Purser Terminal, the image's terminal, opens in its own window. Anything that changes the system still asks for run0 and your key there." : "This role cannot open a terminal from here." }));

    // ---- the commands -----------------------------------------------------------------------------------------------
    var cmds = h("section", { cls: "sc-card tm-cmds" }, h("div", { cls: "sc-h", text: "SAFE COMMANDS · READ-ONLY" }));
    var groups = [];
    COMMANDS.forEach(function (c) { if (groups.indexOf(c.group) < 0) groups.push(c.group); });
    groups.forEach(function (g) {
      cmds.appendChild(h("div", { cls: "tm-g", text: g }));
      COMMANDS.filter(function (c) { return c.group === g; }).forEach(function (c) {
        var code = h("code", { cls: "tm-code", text: c.cmd });
        cmds.appendChild(h("div", { cls: "tm-row", "data-cmd": c.cmd },
          h("div", { cls: "tm-main" }, h("div", { cls: "tm-line" }, h("span", { cls: "tm-ps", text: "$" }), code, h("span", { cls: "tm-tag", text: "READ-ONLY" })), h("p", { cls: "tm-what", text: c.what }), h("p", { cls: "tm-doc", text: "Documented in " + c.doc })),
          ui("pick", "Copy", function () { copy(c.cmd, code); }, { cls: "sc-ghost tm-copy", "aria-label": "Copy " + c.cmd })));
      });
    });
    cmds.appendChild(h("p", { cls: "faint", text: "Copy, then paste into the terminal (Ctrl+Shift+V). Purser never runs these for you." }));

    // ---- the purser-* programs on this machine ----------------------------------------------------------------------
    var progs = h("section", { cls: "sc-card tm-progs" }, h("div", { cls: "sc-h", text: "PURSER'S PROGRAMS ON THIS MACHINE" }));
    var plist = h("div", { cls: "sk-cmds" }, h("p", { cls: "faint", text: "Reading…" }));
    progs.appendChild(plist);
    (peek || call)("stack.commands", {}, function (r) {
      plist.textContent = "";
      if (!r || !r.ok || !r.data || !Array.isArray(r.data.commands)) { plist.appendChild(h("p", { cls: "faint", text: (r && r.message) || "Not read." })); return; }
      if (!r.data.commands.length) { plist.appendChild(h("p", { cls: "faint", text: "No purser-* program found in /usr/bin or /usr/libexec/purser." })); return; }
      r.data.commands.slice(0, 200).forEach(function (p) {
        if (typeof p !== "string") return;
        var code = h("code", { text: p });
        plist.appendChild(h("div", { cls: "sk-cmd" }, code, ui("pick", "Copy", function () { copy(p, code); }, { cls: "sc-ghost", "aria-label": "Copy " + p })));
      });
    });

    box.appendChild(h("div", { cls: "tm" }, open, cmds, progs));
  }

  window.PurserTerminal = { mount: mount, COMMANDS: COMMANDS };
})();
