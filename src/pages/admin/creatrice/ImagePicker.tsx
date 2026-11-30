import { useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/providers/trpc";
import { useUpload } from "@/lib/upload";

export type PickedImage = { url: string; caption: string };
type Tab = "ordinateur" | "unsplash" | "adresse";

/**
 * Choisir une image pour une section du Studio : depuis l'ordinateur, dans la banque Unsplash (la photo reste chez
 * Unsplash et le photographe est crédité, comme ses règles le demandent), ou par une adresse (GitHub, un site),
 * recopiée dans notre stockage. Aucune image générée : Laura choisit de vraies photos.
 */
export function ImagePicker({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (img: PickedImage) => void }) {
  const [tab, setTab] = useState<Tab>("unsplash");
  const done = (img: PickedImage) => { onPick(img); onClose(); };
  const tabs: [Tab, string][] = [["unsplash", "Banque Unsplash"], ["ordinateur", "Depuis l’ordinateur"], ["adresse", "Par une adresse"]];
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="pf sm:max-w-[860px] max-h-[88vh] overflow-y-auto" aria-describedby={undefined}>
        <DialogTitle style={{ fontFamily: "var(--pf-serif)", fontWeight: 400, fontSize: 32 }}>Choisir une image</DialogTitle>
        <div role="tablist" className="flex gap-6" style={{ borderBottom: "1px solid var(--pf-line)" }}>
          {tabs.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className="pf-label py-2.5 -mb-px bg-transparent border-0 cursor-pointer"
              style={{ fontSize: 11, borderBottom: `2px solid ${tab === id ? "var(--pf-red)" : "transparent"}`, color: tab === id ? "var(--pf-ink)" : "var(--pf-muted)" }}>{label}</button>
          ))}
        </div>
        {tab === "unsplash" && <UnsplashTab onPick={done} />}
        {tab === "ordinateur" && <ComputerTab onPick={done} />}
        {tab === "adresse" && <AddressTab onPick={done} />}
      </DialogContent>
    </Dialog>
  );
}

function UnsplashTab({ onPick }: { onPick: (img: PickedImage) => void }) {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const q = trpc.studio.unsplash.useQuery({ query, page }, { enabled: !!query, retry: false });
  const chosen = trpc.studio.unsplashChosen.useMutation();
  const data = q.data;
  return (
    <div className="flex flex-col gap-4">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) { setPage(1); setQuery(draft.trim()); } }}>
        <input autoFocus className="pf-field flex-1 text-[14px]" placeholder="Rechercher : nature, mains, lumière, réunion…" value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button type="submit" className="pf-btn pf-btn-red pf-btn-sm" disabled={!draft.trim()}>Rechercher</button>
      </form>
      <p className="text-[12px] pf-muted pf-light">Les photos restent chez Unsplash et le photographe est crédité sous l’image. Unsplash ne permet pas d’écarter les images générées par IA : choisissez de vraies photos.</p>
      {q.isFetching && <p className="pf-muted text-[13px]">Recherche…</p>}
      {q.error && <p className="text-[13px]" style={{ color: "var(--pf-red)" }}>{q.error.message}</p>}
      {data && !data.configured && <p className="pf-surface p-5 text-[13px]">La banque Unsplash n’est pas encore reliée : il manque la clé d’accès (UNSPLASH_ACCESS_KEY) sur Render. Les deux autres onglets fonctionnent déjà.</p>}
      {data?.configured && !data.photos.length && !q.isFetching && <p className="pf-muted text-[13px]">Aucune photo pour « {query} ».</p>}
      {data?.configured && data.photos.length > 0 && (
        <>
          <div className="grid gap-3 grid-cols-2 sm:grid-cols-3">
            {data.photos.map((p) => (
              <button key={p.id} type="button" className="flex flex-col text-left bg-transparent border-0 p-0 cursor-pointer group" title={p.alt}
                onClick={() => { chosen.mutate({ downloadLocation: p.downloadLocation }); onPick({ url: p.url, caption: `Photo : ${p.author} sur Unsplash (@${p.username})` }); }}>
                <span className="block overflow-hidden" style={{ aspectRatio: "4 / 3", background: "var(--pf-s2)" }}><img src={p.thumb} alt={p.alt} loading="lazy" className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform" /></span>
                <span className="text-[11px] pf-muted mt-1 truncate">{p.author}</span>
              </button>
            ))}
          </div>
          {data.totalPages > 1 && (
            <div className="flex justify-between items-center text-[12px]">
              <button type="button" className="pf-link" disabled={page <= 1} onClick={() => setPage(page - 1)}>← Précédentes</button>
              <span className="pf-muted">Page {page} sur {Math.min(data.totalPages, 50)}</span>
              <button type="button" className="pf-link" disabled={page >= Math.min(data.totalPages, 50)} onClick={() => setPage(page + 1)}>Suivantes →</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ComputerTab({ onPick }: { onPick: (img: PickedImage) => void }) {
  const up = useUpload("courseImage");
  const pick = async (f: File | undefined) => {
    if (!f) return;
    try { const r = await up.upload(f); if (!r.publicUrl) throw new Error("L’image n’a pas d’adresse publique."); onPick({ url: r.publicUrl, caption: "" }); } catch (e) { toast.error(e instanceof Error ? e.message : "Envoi impossible"); }
  };
  return (
    <label className="flex flex-col items-center justify-center gap-2 min-h-[220px] cursor-pointer text-[13px] pf-muted" style={{ border: "1px dashed #CFC5BB", background: "var(--pf-s1)" }}
      onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void pick(e.dataTransfer.files[0]); }}>
      {up.busy ? `Envoi… ${up.progress ?? 0} %` : <><span>Glissez une photo ici, ou cliquez pour la choisir</span><span className="text-[11px]">JPG, PNG, WebP ou GIF · 10 Mo au plus</span></>}
      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
    </label>
  );
}

function AddressTab({ onPick }: { onPick: (img: PickedImage) => void }) {
  const [url, setUrl] = useState("");
  const fetchIt = trpc.studio.imageFromUrl.useMutation({ onSuccess: (r) => onPick({ url: r.url, caption: "" }), onError: (e) => toast.error(e.message) });
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (url.trim()) fetchIt.mutate({ url: url.trim() }); }}>
      <input autoFocus type="url" className="pf-field text-[14px]" placeholder="https://github.com/…/image.jpg ou l’adresse d’une image" value={url} onChange={(e) => setUrl(e.target.value)} />
      <p className="text-[12px] pf-muted pf-light">Une image d’un dépôt GitHub public (la page de l’image suffit) ou de n’importe quel site. Elle est recopiée dans Présence : elle reste même si elle disparaît de sa source.</p>
      <button type="submit" className="pf-btn pf-btn-red pf-btn-sm self-start" disabled={!url.trim() || fetchIt.isPending}>{fetchIt.isPending ? "Récupération…" : "Ajouter l’image"}</button>
    </form>
  );
}
