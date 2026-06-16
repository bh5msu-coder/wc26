import { requireUserId } from "@/lib/session";
import { getPoolView, getFixtures } from "@/server/pools";
import { notFound } from "next/navigation";
import { FixturesClient } from "@/components/fixtures/FixturesClient";

export default async function FixturesPage({ params }: { params: { poolId: string } }) {
  const userId = await requireUserId();
  const pool = await getPoolView(params.poolId, userId);
  if (!pool) notFound();
  const fixtures = await getFixtures();
  const nations = pool.nations.map((n) => ({ code: n.code, flag: n.flag, ownerId: n.ownerId }));

  return <FixturesClient fixtures={fixtures} nations={nations} poolName={pool.name} />;
}
