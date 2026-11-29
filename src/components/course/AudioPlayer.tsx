import { useRef, useState } from "react";
import { Pause, Play } from "lucide-react";

const clock = (s: number) => (Number.isFinite(s) && s > 0 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00");

/**
 * Un enregistrement lu dans la page (maquette « Espace créateur · modifier une expérience ») : bouton rond, titre,
 * durée et barre d'avancement qu'on peut déplacer. Pas de téléchargement imposé.
 */
export function AudioPlayer({ url, title, caption, tag }: { url: string; title: string; caption?: string; tag?: boolean }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);
  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) void a.play().catch(() => setFailed(true));
    else a.pause();
  };
  const name = title.trim() || "Audio";
  const pct = duration ? Math.min(100, (time / duration) * 100) : 0;
  return (
    <figure className="not-prose m-0 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3.5 px-4 py-3.5 rounded-[14px]" style={{ background: "var(--p-surface-2)" }}>
        <button type="button" onClick={toggle} aria-label={playing ? `Mettre en pause ${name}` : `Écouter ${name}`} className="w-11 h-11 flex-none rounded-full flex items-center justify-center text-white" style={{ background: "var(--p-accent)" }}>
          {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" className="ml-0.5" />}
        </button>
        <div className="flex-[1_1_220px] min-w-0 flex flex-col gap-[7px]">
          <div className="flex justify-between gap-2.5 text-[13.5px]"><span className="font-medium min-w-0 truncate">{name}</span><span className="p-muted flex-none tabular-nums">{clock(time)} / {clock(duration)}</span></div>
          <div className="relative h-4 flex items-center">
            <div aria-hidden="true" className="w-full h-1 rounded-full" style={{ background: "var(--p-line-2)" }}><div className="h-1 rounded-full" style={{ width: `${pct}%`, background: "var(--p-accent)" }} /></div>
            <input type="range" min={0} max={duration || 0} step={0.1} value={time} disabled={!duration} aria-label={`Avancement de ${name}`} className="absolute inset-0 w-full opacity-0 cursor-pointer"
              onChange={(e) => { const a = audio.current; if (a) { a.currentTime = Number(e.target.value); setTime(a.currentTime); } }} />
          </div>
        </div>
        {tag && <span className="text-[11px] p-muted">Audio</span>}
        <audio ref={audio} src={url} preload="metadata" className="hidden"
          onLoadStart={() => { setPlaying(false); setTime(0); setDuration(0); setFailed(false); }}
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)} onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} onError={() => setFailed(true)} />
      </div>
      {failed && <span className="text-[12.5px] p-muted">Cet enregistrement ne se lit pas ici. <a href={url} target="_blank" rel="noopener noreferrer" className="p-link">L’ouvrir dans un nouvel onglet</a></span>}
      {caption?.trim() && <figcaption className="text-[13px] p-muted px-0.5">{caption}</figcaption>}
    </figure>
  );
}
