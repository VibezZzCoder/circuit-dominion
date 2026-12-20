// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL-3.0 section 7 apply; see NOTICE.md.
import assert from "node:assert/strict";
import { makeUnit, seededRng } from "./matchup-simulations.mjs";
import { getDuelAiIntent } from "../src/ai.js";
import { createBoardGrid } from "../src/board.js";
import { startCombat, updateCombat } from "../src/combat.js";
import { createInitialState } from "../src/state.js";
import { UNIT_DEFS } from "../src/units.js";
import { ENERGY, FACTIONS } from "../src/utils.js";

const types = (side) => Object.values(UNIT_DEFS).filter(def => def.faction === side).map(def => def.id);
const audio = { beep() {} };
const dt = 1 / 60;
const limit = 6000; // 100 live seconds, including 40 at maximum overtime damage.
const moveToCover = process.argv.includes("--behind-cover");

function idleDuel(solarType, voidType, voidStarts, energy, difficulty, seed) {
  const previous = Math.random;
  Math.random = seededRng(seed);
  try {
    const game = createInitialState("ai", difficulty);
    game.board = createBoardGrid();
    game.board[4][4].energy = energy;
    const solar = makeUnit(solarType, "S");
    const cpu = makeUnit(voidType, "V");
    game.units = [solar, cpu];
    const combat = startCombat(game, voidStarts ? cpu : solar, voidStarts ? solar : cpu, 4, 4);
    combat.countdown = 0;
    combat.state = "combatActive";
    const human = combat.fighters[voidStarts ? 1 : 0];
    assert.equal(human.controller, "p1");
    assert.equal(combat.fighters[voidStarts ? 0 : 1].controller, "ai");
    // Optional second survey: move toward the near block's lane, then stop.
    const direction = (energy === ENERGY.LIGHT ? -1 : 1) * (voidStarts ? -1 : 1);
    for (let frame = 1; frame <= limit; frame++) {
      const actions = moveToCover && frame <= 40 ? { p1MoveY: direction } : {};
      updateCombat(game, actions, dt, combat.nowMs + dt * 1000, audio);
      if (combat.state !== "combatActive") {
        assert.equal(combat.state, "combatResolving");
        assert.ok(human.hp <= 0, "Idle player must be knocked out");
        return frame;
      }
    }
    return null;
  } finally {
    Math.random = previous;
  }
}

let stalls = 0;
for (const voidStarts of [false, true]) {
  for (const difficulty of ["easy", "standard", "hard"]) {
    const byArena = { [ENERGY.LIGHT]: 0, [ENERGY.DARK]: 0, [ENERGY.NEUTRAL]: 0 };
    let total = 0;
    let longest = 0;
    let example;
    for (const solar of types(FACTIONS.SOLAR)) {
      for (const cpu of types(FACTIONS.VOID)) {
        for (const energy of Object.keys(byArena)) {
          for (let seed = 1; seed < 65536; seed += 4096) {
            const frames = idleDuel(solar, cpu, voidStarts, energy, difficulty, seed);
            total++;
            if (frames === null) {
              stalls++;
              byArena[energy]++;
              example ??= { solar, cpu, energy, seed };
            } else longest = Math.max(longest, frames);
          }
        }
      }
    }
    assert.equal(total, 1728);
    console.log(voidStarts ? "Void attacks" : "Solar attacks", difficulty,
      { total, stalls: byArena, longest, ...(example && { example }) });
  }
}
assert.equal(stalls, 0, "Duels still live after 6,000 steps");

// Compare fresh decisions with identical unobstructed ones. Cached calls
// must not advance either counter or consume extra random numbers.
function checkSteering() {
  const game = createInitialState("ai", "hard");
  game.board = createBoardGrid();
  const combat = startCombat(game, makeUnit("CC", "S"), makeUnit("EC", "V"), 4, 4);
  const [human, cpu] = combat.fighters;
  human.x = cpu.x - 300;
  cpu.attackCooldown = 1;
  cpu.touchedCover = true;
  let now = 0;
  function decide(side = 0) {
    const clear = { ...cpu, touchedCover: false, aiDetourLeft: 0 };
    let draws = 0;
    const rng = () => { draws++; return 0.25; };
    const expected = getDuelAiIntent(clear, human, combat, now, "hard", rng);
    const normalDraws = draws;
    draws = 0;
    const actual = getDuelAiIntent(cpu, human, combat, now, "hard", rng);
    assert.equal(getDuelAiIntent(cpu, human, combat, now + 1, "hard", rng), actual);
    assert.equal(draws, normalDraws);
    if (side) {
      assert.equal(Math.abs(actual.moveX), 0);
      assert.equal(actual.moveY, side);
      assert.ok(!actual.useAttack && !actual.useSpecial);
    } else assert.deepEqual(actual, expected);
    now += 100;
    return actual;
  }
  for (let i = 0; i < 23; i++) decide();
  cpu.touchedCover = false;
  decide();
  cpu.touchedCover = true;
  for (let i = 0; i < 23; i++) decide();
  decide(-1);
  cpu.attackCooldown = 0;
  assert.ok(decide().useAttack);
  cpu.specialCooldown = 0;
  assert.ok(decide().useSpecial);
  cpu.attackCooldown = cpu.specialCooldown = 1;
  for (let i = 0; i < 13; i++) decide(-1);
  for (let i = 0; i < 23; i++) decide();
  decide(1);
  human.hp--;
  decide();
}
checkSteering();
