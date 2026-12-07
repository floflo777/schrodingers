/** empty tiles with the exact geometry of CatTile, so loading never shifts the layout */
export function TileShells({ n, className, label }: { n: number; className: string; label: string }) {
  return (
    <ul className={className} aria-busy="true" aria-label={label}>
      {Array.from({ length: n }, (_, i) => (
        <li key={i}><div className="tile shell"><div className="art" /><div className="cap" /></div></li>
      ))}
    </ul>
  );
}
