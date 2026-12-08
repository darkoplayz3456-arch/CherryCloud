import { redirect } from "next/navigation";
import { getAdminSession } from "@/lib/auth";
import { fleetView } from "@/lib/store";
import Nav from "@/components/Nav";
import GlitchText from "@/components/GlitchText";
import ServersGrid from "./ServersGrid";

export const dynamic = "force-dynamic";

export default async function MyServersPage() {
  const s = await getAdminSession();
  if (!s) redirect("/login");
  const servers = fleetView(false);
  return (
    <>
      <Nav username={s.u} />
      <div className="page fade-in">
        <div className="page-head">
          <div>
            <h1><GlitchText>My Servers</GlitchText></h1>
            <div className="sub">
              {servers.length} LXC records. Hover a card for the 3D tilt. Every value shown is either plan data
              (labeled) or real agent-reported data — never invented.
            </div>
          </div>
        </div>
        <ServersGrid servers={servers} />
      </div>
    </>
  );
}
