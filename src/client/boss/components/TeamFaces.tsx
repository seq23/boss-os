/**
 * THE TEAM'S FACES AT THE TOP OF ☰ MORE (her yes to the layout, 5 Dec 2026). One tap on a face opens
 * that teammate's page (/?tab=team&agent=<id>), so any of them is two taps from Today. The roster is
 * read once a session (the same /duties/team the Team cards read); a failed read says so in one line.
 */
import { useEffect, useState } from "react";
import { api } from "../api";
import { agentStatus } from "../lib/team";

type Face = { id: string; name: string; role: string; duty_count?: number; paused_count?: number };
let cached: Face[] | null = null;

export function TeamFaces({ onOpen }: { onOpen: (id: string) => void }) {
  const [team, setTeam] = useState<Face[] | null | "failed">(cached);
  useEffect(() => {
    if (cached) return;
    api.teamCards().then((r) => { cached = r.team; setTeam(r.team); }).catch(() => setTeam("failed"));
  }, []);
  if (team === "failed") return <p className="more-faces-note" role="status">The team did not load. Team, below, opens every page.</p>;
  if (team === null) return <div className="more-faces" aria-busy="true" />;
  return (
    <div className="more-faces" role="list" aria-label="Your team" data-testid="more-faces">
      {team.map((t) => {
        const s = agentStatus(t.name, { total: t.duty_count ?? 0, paused: t.paused_count ?? 0 });
        return (
          <button key={t.id} role="listitem" className="more-face" onClick={() => onOpen(t.id)}
                  aria-label={`${t.name}, ${t.role}${s && !s.on ? `, ${s.word.toLowerCase()}` : ""}. Open her office`}>
            <img src={`/employees-boss/${t.name.toLowerCase()}.jpg`} alt={`${t.name} — an AI-generated portrait of a person who does not exist`} loading="eager"
                 onError={(ev) => { (ev.currentTarget as HTMLImageElement).style.visibility = "hidden"; }} />
            <span>{t.name}</span>
          </button>
        );
      })}
    </div>
  );
}
