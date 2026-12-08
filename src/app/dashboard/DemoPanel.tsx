"use client";
import Terminal from "@/components/Terminal";

// Live demo terminal for the runtime running on THIS host (server.mjs).
// Honest labeling: this is a real PTY on the panel host — not a customer LXC.
export default function DemoPanel() {
  return (
    <>
      <div className="info-box">
        Live PTY on this panel host via the runtime module — real <code>unshare</code> user-namespace container when
        the template is built, otherwise the host shell. Customer LXCs get the same terminal stack once your host
        agent registers them.
      </div>
      <Terminal serverId="demo-0" height={380} title="demo-0 — panel host PTY" />
    </>
  );
}
