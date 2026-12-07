import { pageMetadata } from "@/metadata";
import { ActivityFeed } from "@/components/ActivityFeed";

export const metadata = pageMetadata({ title: "Activity", path: "/activity", description: "Mints, listings, sales and offers, newest first." });

export default function ActivityPage() {
  return (
    <div className="wrap">
      <div className="page-head">
        <h1>Activity</h1>
        <p className="soft">Everything that happens on the contracts, newest first: mints, listings, sales, offers and the punks the vault buys.</p>
      </div>
      <ActivityFeed />
    </div>
  );
}
