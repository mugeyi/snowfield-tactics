import * as defensive from "./defensive.mjs";
import * as aggressive from "./aggressive.mjs";
import * as evasive from "./evasive.mjs";
import * as apex from "./snowfield_apex_commander.mjs";
import * as advanced from "./advanced-squad-commander.mjs";
import * as defensiveV2 from "./defensive-v2.mjs";
import * as aggressiveV2 from "./aggressive-v2.mjs";
import * as evasiveV2 from "./evasive-v2.mjs";
import * as apexV2 from "./apex-v2.mjs";
import * as adaptiveV2 from "./adaptive-v2.mjs";

export const BUILT_IN_STRATEGIES = {
  defensive,
  aggressive,
  evasive,
  apex,
  advanced,
  "defensive-v2": defensiveV2,
  "aggressive-v2": aggressiveV2,
  "evasive-v2": evasiveV2,
  "apex-v2": apexV2,
  "adaptive-v2": adaptiveV2
};
