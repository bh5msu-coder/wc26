import { requireUserId } from "@/lib/session";
import { getPoolView, getFixtures } from "@/server/pools";
import { notFound } from "next/navigation";
import { PredictionsClient, type PredManager, type PredNation } from "@/components/predictions/PredictionsClient";
import { pairKey, type LockedGroup, type LockedKO } from "@/lib/simulate";

export default async function PredictionsPage({ params }: { params: { poolId: string } }) {
  const userId = await requireUserId();
  const pool = await getPoolView(params.poolId, userId);
  if (!pool) notFound();
  const fixtures = await getFixtures();

  const totalByMembership = new Map(pool.standings.map((s) => [s.manager.membershipId, s.total]));
  const managers: PredManager[] = pool.managers.map((m) => ({
    membershipId: m.membershipId,
    name: m.name,
    color: m.color,
    isYou: m.isYou,
    baseTotal: totalByMembership.get(m.membershipId) ?? 0,
  }));

  // The full 48-team field feeds the simulator — every manager's nations have a real
  // shot, not just the eight currently in the quarter-final bracket.
  const nations: PredNation[] = pool.nations.map((n) => ({
    code: n.code,
    name: n.name,
    flag: n.flag,
    group: n.group,
    strength: n.strength,
    ownerId: n.ownerId,
    fifaRank: n.fifaRank,
  }));

  // Entered results become "locked" matches: the simulator treats them as fact and does
  // NOT re-credit their points (those are already in each manager's baseTotal), so it only
  // plays the unplayed remainder of the tournament forward.
  const lockedGroup: LockedGroup = {};
  const lockedKO: LockedKO = {};
  for (const f of fixtures) {
    if (f.hs == null || f.as == null) continue;
    if (f.homeCode === "TBD" || f.awayCode === "TBD") continue;
    const key = pairKey(f.homeCode, f.awayCode);
    if (f.stage.toLowerCase().startsWith("group")) {
      lockedGroup[key] = { [f.homeCode]: f.hs, [f.awayCode]: f.as };
    } else if (f.hs !== f.as) {
      // Decisive knockout result. (A drawn KO settled on penalties has no winner field on
      // the fixture, so it's left unresolved for the sim rather than guessed.)
      const winner = f.hs > f.as ? f.homeCode : f.awayCode;
      lockedKO[key] = { winner, goals: { [f.homeCode]: f.hs, [f.awayCode]: f.as } };
    }
  }

  return (
    <PredictionsClient
      managers={managers}
      nations={nations}
      lockedGroup={lockedGroup}
      lockedKO={lockedKO}
      weights={pool.weights}
      stageLabel={pool.stageLabel}
    />
  );
}
