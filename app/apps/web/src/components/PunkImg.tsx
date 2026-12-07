"use client";
import { usePunkImage } from "@/lib/queries";

// CryptoPunksData.punkImageSvg returns "data:image/svg+xml;utf8,<svg…>": re-encode the payload so
// characters like '#' cannot break the URL. Stays a data: URI (CSP img-src data:).
function toSrc(raw: string): string {
  const i = raw.indexOf(",");
  return i < 0 ? raw : "data:image/svg+xml;charset=utf-8," + encodeURIComponent(raw.slice(i + 1));
}

export function PunkImg({ index }: { index: number }) {
  const { data, isError } = usePunkImage(index);
  if (data) return <img className="px" src={toSrc(data)} alt={`CryptoPunk ${index}`} width={24} height={24} />;
  return <span className="ph" aria-label={`CryptoPunk ${index}`}>{isError ? `#${index}` : ""}</span>;
}

export function PunkCard({ index }: { index: number }) {
  return (
    <a className="punk" href={`https://cryptopunks.app/cryptopunks/details/${index}`} target="_blank" rel="noopener noreferrer">
      <div className="art"><PunkImg index={index} /></div>
      <div className="cap">Punk #{index}</div>
    </a>
  );
}
