import { pageMetadata } from "@/metadata";
import { Suspense } from "react";
import { CatView } from "@/components/cat/CatView";

// One static page for every cat: the id comes from the query string (/cat?id=123).
export const metadata = pageMetadata({ title: "Cat", path: "/cat" });

export default function CatPage() {
  return (
    <Suspense fallback={<div className="wrap"><div className="crumbs">&nbsp;</div></div>}>
      <CatView />
    </Suspense>
  );
}
