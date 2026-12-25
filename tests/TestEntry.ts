// Exposes the app's real modules so tests can run media through them without tapping through screens.
import { analyze, probe } from "../web/src/analysis";
import { estimate, processJob } from "../web/src/engine";
import { native } from "../web/src/native";
import { defaultOptions, makePlan } from "../web/src/planner";
import * as profiles from "../web/src/profiles";

export { profiles, defaultOptions, makePlan, native };
let n = 0;
export async function go(target: string, over: object, withEstimate = false) {
  const [p, f] = target.split("/"), spec = profiles.spec(p, f);
  const [picked] = await native.pick();
  const m = await analyze(picked), plan = makePlan(m.kind, m.info, m.type, spec, { ...defaultOptions, ...over }, true);
  const est = withEstimate ? await estimate(m, plan) : null, stages: [string, number][] = [];
  const r = await processJob(`j${++n}x`, m, plan, spec, { cancelled: () => false, stage: (s, v) => stages.push([s, v]) });
  return { info: m.info, assessment: m.assessment, suggestions: m.suggestions, plan, est, r, stages };
}
export { probe };
