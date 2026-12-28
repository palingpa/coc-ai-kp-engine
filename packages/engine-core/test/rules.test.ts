import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDamage,
  applyLuckToCheck,
  BOUT_OF_MADNESS_REALTIME,
  BOUT_OF_MADNESS_SUMMARY,
  buildInvestigatorSheet,
  combinePercentileDice,
  computeLuckCostForSuccess,
  evaluateOutcomeLevel,
  exportInvestigatorSheetJson,
  importInvestigatorSheetJson,
  isSecretCheck,
  maxDiceExpression,
  performCheck,
  performPushRoll,
  resetDailySanTracker,
  resolveDyingConCheck,
  resolveOpposedCheck,
  resolveSanCheck,
  rollBoutOfMadness,
  rollD100,
  rollDiceExpression,
  rollInvestigatorAttributes,
  validateCharacterCreationDraft,
  validateDiceExpression,
  type CharacterCreationDraft,
  type CheckRequest,
  type RngFn,
} from '../dist/index.js';

function createSeqRng(sequence: number[]): RngFn {
  let idx = 0;
  return (min, maxInclusive) => {
    assert.ok(idx < sequence.length, `RNG exhausted at index ${idx} for [${min}, ${maxInclusive}]`);
    const v = sequence[idx]!;
    idx += 1;
    assert.ok(
      v >= min && v <= maxInclusive,
      `Mock RNG value ${v} out of bounds [${min}, ${maxInclusive}]`
    );
    return v;
  };
}

function makeSampleDraft(): CharacterCreationDraft {
  return {
    name: '林远',
    gender: '男',
    age: 29,
    residence: '滨海市',
    birthplace: '滨海市',
    occupationId: 'private_investigator',
    attributes: {
      STR: 60,
      CON: 60,
      SIZ: 60,
      DEX: 70,
      APP: 55,
      INT: 75,
      POW: 65,
      EDU: 70,
    },
    luck: 55,
    creditRating: 20,
    // Private investigator: EDU*2 + max(STR,DEX)*2 = 140 + 140 = 280 points
    // Fixed skills: art_craft, disguise, law, library_use, psychology, spot_hidden, fast_talk (+ 1 freeChoice)
    occupationSkillPoints: {
      spot_hidden: 45, // 25 + 45 = 70
      library_use: 40, // 20 + 40 = 60
      psychology: 50, // 10 + 50 = 60
      fast_talk: 45, // 5 + 45 = 50
      law: 30, // 5 + 30 = 35
      listen: 50, // 1 free choice slot: 20 + 50 = 70
    }, // total = 20 (CR) + 260 = 280
    // Interest budget = INT*2 = 150
    interestSkillPoints: {
      firearms_handgun: 50, // 20 + 50 = 70
      stealth: 40, // 20 + 40 = 60
      dodge: 30, // 35 + 30 = 65
      first_aid: 30, // 30 + 30 = 60
    }, // total = 150
    backstory: {
      personalDescription: '常穿旧风衣的冷静调查员',
    },
  };
}

describe('CoC 7th Dice & CSPRNG Engine', () => {
  it('parses and rolls complex dice expressions accurately', () => {
    assert.equal(validateDiceExpression('1d100'), true);
    assert.equal(validateDiceExpression('(2d6+6)*5'), true);
    assert.equal(validateDiceExpression('1d4+1d6-2'), true);
    assert.equal(validateDiceExpression('invalid_dice'), false);

    // 2d6+6 with rolls [3, 5] => 14
    const r1 = rollDiceExpression('2d6+6', createSeqRng([3, 5]));
    assert.equal(r1.total, 14);
    assert.deepEqual(r1.rawRolls, [3, 5]);

    // 3d6*5 with rolls [4, 5, 3] => 12 * 5 = 60
    const r2 = rollDiceExpression('3d6*5', createSeqRng([4, 5, 3]));
    assert.equal(r2.total, 60);

    // (2d6+6)*5 with rolls [2, 4] => (6+6)*5 = 60
    const r3 = rollDiceExpression('(2d6+6)*5', createSeqRng([2, 4]));
    assert.equal(r3.total, 60);

    // 1d4+1d6 with rolls [4, 6] => 10
    const r4 = rollDiceExpression('1d4+1d6', createSeqRng([4, 6]));
    assert.equal(r4.total, 10);

    // 1d3 max & live CSPRNG bounds check
    assert.equal(maxDiceExpression('1d10+2'), 12);
    for (let i = 0; i < 50; i += 1) {
      const live = rollDiceExpression('1d3');
      assert.ok(live.total >= 1 && live.total <= 3);
    }
  });

  it('handles CoC 7th percentile 00+0 = 100 and multi bonus/penalty dice accurately', () => {
    assert.equal(combinePercentileDice(0, 0), 100);
    assert.equal(combinePercentileDice(0, 1), 1);
    assert.equal(combinePercentileDice(9, 0), 90);

    // 2 bonus dice: units=0, tens=[0, 5, 2] -> candidates [100, 50, 20] -> picks 20 (NOT 100!)
    const bonus = rollD100({ bonusDice: 2, rng: createSeqRng([0, 0, 5, 2]) });
    assert.equal(bonus.rolledValue, 20);
    assert.equal(bonus.chosenTens, 2);
    assert.deepEqual(bonus.candidates, [100, 50, 20]);

    // 2 penalty dice: units=0, tens=[3, 0, 7] -> candidates [30, 100, 70] -> picks 100!
    const penalty = rollD100({ penaltyDice: 2, rng: createSeqRng([0, 3, 0, 7]) });
    assert.equal(penalty.rolledValue, 100);
    assert.equal(penalty.chosenTens, 0);

    // Bonus and penalty cancel out: 1 bonus + 1 penalty => net 0 => standard 1 tens die
    const cancel = rollD100({ bonusDice: 1, penaltyDice: 1, rng: createSeqRng([7, 4]) });
    assert.equal(cancel.netModifier, 0);
    assert.equal(cancel.tensDice.length, 1);
    assert.equal(cancel.rolledValue, 47);
  });
});

describe('CoC 7th Check Engine, Luck, Push & Opposed', () => {
  it('evaluates all CoC 7th outcome tiers including critical and fumble threshold (<50 vs >=50)', () => {
    assert.equal(evaluateOutcomeLevel(1, 60), 'critical');
    assert.equal(evaluateOutcomeLevel(12, 60), 'extreme_success'); // 60/5 = 12
    assert.equal(evaluateOutcomeLevel(30, 60), 'hard_success'); // 60/2 = 30
    assert.equal(evaluateOutcomeLevel(60, 60), 'regular_success');
    assert.equal(evaluateOutcomeLevel(61, 60), 'failure');
    assert.equal(evaluateOutcomeLevel(96, 60), 'failure'); // >=50: 96 is NOT fumble
    assert.equal(evaluateOutcomeLevel(100, 60), 'fumble');

    // Skill < 50: 96-100 is fumble
    assert.equal(evaluateOutcomeLevel(95, 45), 'failure');
    assert.equal(evaluateOutcomeLevel(96, 45), 'fumble');
    assert.equal(evaluateOutcomeLevel(99, 25), 'fumble');
    assert.equal(evaluateOutcomeLevel(100, 25), 'fumble');
  });

  it('supports public/secret flags, Luck spend (with prohibitions), and Push Roll', () => {
    const req: CheckRequest = {
      checkId: 'chk_1',
      actorId: 'inv_1',
      actorName: '林远',
      kind: 'skill',
      skillId: 'spot_hidden',
      skillName: '侦查',
      targetValue: 60,
      difficulty: 'hard', // threshold 30
      bonusDice: 0,
      penaltyDice: 0,
      visibility: 'secret',
      pushable: true,
      canSpendLuck: true,
      isPushed: false,
      reason: '搜查暗格',
    };
    assert.equal(isSecretCheck(req), true);

    // Roll 38 (units=8, tens=3) => fails Hard (30) even though <= Regular (60)
    const failed = performCheck(req, { rng: createSeqRng([8, 3]) });
    assert.equal(failed.rolledValue, 38);
    assert.equal(failed.outcomeLevel, 'regular_success');
    assert.equal(failed.success, false);
    assert.equal(computeLuckCostForSuccess(38, 60, 'hard'), 8);

    // Spend 8 Luck to reach 30 (Hard success)
    const lucked = applyLuckToCheck(failed, 50);
    assert.equal(lucked.ok, true);
    if (lucked.ok) {
      assert.equal(lucked.luckSpent, 8);
      assert.equal(lucked.remainingLuck, 42);
      assert.equal(lucked.result.rolledValue, 30);
      assert.equal(lucked.result.outcomeLevel, 'hard_success');
      assert.equal(lucked.result.success, true);
    }

    // Forbidden: spending Luck on Fumble
    const fumbleRes = performCheck(req, { rng: createSeqRng([0, 0]) }); // 100
    assert.equal(fumbleRes.outcomeLevel, 'fumble');
    assert.equal(applyLuckToCheck(fumbleRes, 99).ok, false);

    // Forbidden: spending Luck on SAN or Luck check
    const sanFail = performCheck(
      {
        ...req,
        kind: 'san',
        skillName: '理智',
        difficulty: 'regular',
        sanLossOnSuccess: '0',
        sanLossOnFailure: '1D4',
      },
      { rng: createSeqRng([5, 7, 3]) } // roll 75 vs 60 fail, loss 3
    );
    assert.equal(applyLuckToCheck(sanFail, 99).ok, false);

    const luckFail = performCheck(
      { ...req, kind: 'luck', skillName: '幸运', difficulty: 'regular' },
      { rng: createSeqRng([5, 7]) }
    );
    assert.equal(applyLuckToCheck(luckFail, 99).ok, false);

    // Push Roll: allowed once on failed pushable skill check
    const pushed = performPushRoll(failed, { rng: createSeqRng([2, 2]) }); // 22 <= 30 Hard success
    assert.equal(pushed.ok, true);
    if (pushed.ok) {
      assert.equal(pushed.result.isPushed, true);
      assert.equal(pushed.result.success, true);
      // Cannot push a second time or after success
      assert.equal(performPushRoll(pushed.result, { rng: createSeqRng([1, 1]) }).ok, false);
    }

    // Cannot push SAN check
    assert.equal(performPushRoll(sanFail, { rng: createSeqRng([1, 1]) }).ok, false);
  });

  it('resolves opposed checks by success tier first, then higher target value on ties', () => {
    // Both Hard success, actor target 70 > opponent target 50 => actor wins
    const tieTier = resolveOpposedCheck(
      { actorId: 'a', actorName: 'A', skillName: '格斗', targetValue: 70 },
      { actorId: 'b', actorName: 'B', skillName: '格斗', targetValue: 50 },
      { rng: createSeqRng([0, 3, 0, 2]) } // A rolls 30 (Hard <=35), B rolls 20 (Hard <=25)
    );
    assert.equal(tieTier.actorOutcome, 'hard_success');
    assert.equal(tieTier.opponentOutcome, 'hard_success');
    assert.equal(tieTier.winner, 'actor');

    // Actor Regular (60), Opponent Extreme (10 vs 60) => opponent wins
    const higherTier = resolveOpposedCheck(
      { actorId: 'a', actorName: 'A', skillName: '心理学', targetValue: 80 },
      { actorId: 'b', actorName: 'B', skillName: '话术', targetValue: 60 },
      { rng: createSeqRng([5, 6, 0, 1]) } // A rolls 65 (Regular), B rolls 10 (Extreme <=12)
    );
    assert.equal(higherTier.winner, 'opponent');
  });
});

describe('CoC 7th Combat, Damage, Armor, Major Wound & Dying', () => {
  it('applies armor, penetration, weapon-tag bypass/resistance, Major Wound, and Dying states', () => {
    const inv = buildInvestigatorSheet(makeSampleDraft());
    // CON 60, SIZ 60 => hpMax = 12, major wound threshold = 6
    const armored = { ...inv, armor: 4 };

    // Damage 8 with armor 4 and armorPiercing 2 => effective armor 2 => final damage 6 (>=6 Major Wound!)
    const hit1 = applyDamage(armored, { amount: 8, armorPiercing: 2 });
    assert.equal(hit1.effectiveArmor, 2);
    assert.equal(hit1.finalDamage, 6);
    assert.equal(hit1.hpAfter, 6);
    assert.equal(hit1.triggeredMajorWound, true);
    assert.equal(hit1.requiresConRollForConsciousness, true);
    assert.equal(hit1.triggeredDying, false);

    // Non-enchanted weapon vs resistance requiring 'enchanted' with 0 multiplier => 0 damage
    const resisted = applyDamage(hit1.investigator, {
      amount: 10,
      weaponTags: ['firearm'],
      requiredWeaponTags: ['enchanted'],
      nonMatchingDamageMultiplier: 0,
    });
    assert.equal(resisted.resistanceApplied, true);
    assert.equal(resisted.finalDamage, 0);

    // Enchanted weapon bypasses flesh_ward armor completely and drops major-wounded investigator to 0 HP => Dying!
    const lethalDrop = applyDamage(hit1.investigator, {
      amount: 6,
      weaponTags: ['enchanted'],
      targetArmorTags: ['flesh_ward'],
      armorBypassRule: { targetArmorTag: 'flesh_ward', requiredWeaponTag: 'enchanted' },
    });
    assert.equal(lethalDrop.armorBypassed, true);
    assert.equal(lethalDrop.finalDamage, 6);
    assert.equal(lethalDrop.hpAfter, 0);
    assert.equal(lethalDrop.triggeredDying, true);
    assert.equal(lethalDrop.investigator.condition.dying, true);

    // Dying CON roll fails (roll 85 > CON 60) => dead
    const dyingRes = resolveDyingConCheck(lethalDrop.investigator, {
      rng: createSeqRng([5, 8]),
    });
    assert.equal(dyingRes.survivedRound, false);
    assert.equal(dyingRes.died, true);
    assert.equal(dyingRes.investigator.condition.dead, true);
  });
});

describe('CoC 7th Sanity, Insanity Tables & Elastic Mitigation', () => {
  it('exposes complete 10-item Real-Time and Summary Bout of Madness tables', () => {
    assert.equal(BOUT_OF_MADNESS_REALTIME.length, 10);
    assert.equal(BOUT_OF_MADNESS_SUMMARY.length, 10);
    const bout = rollBoutOfMadness('realtime', createSeqRng([4, 7]));
    assert.equal(bout.symptom.id, 'paranoia');
    assert.equal(bout.durationValue, 7);
    assert.equal(bout.durationUnit, 'rounds');
  });

  it('triggers Temporary Insanity on single loss >=5 with INT success, and Indefinite on >=20% daily loss', () => {
    const inv = buildInvestigatorSheet(makeSampleDraft());
    // Initial SAN = POW = 65; 20% indefinite threshold = floor(65/5) = 13; INT = 75

    // Fail SAN roll (roll 80 > 65), roll 6 on 1D10, INT check succeeds (roll 40 <= 75), bout roll 3 (violence) for 5 rounds
    const res1 = resolveSanCheck(
      inv,
      { lossOnSuccess: '1', lossOnFailure: '1D10', reason: '目睹不可名状之物' },
      { rng: createSeqRng([0, 8, 6, 0, 4, 3, 5]) }
    );
    assert.equal(res1.finalSanLost, 6);
    assert.equal(res1.sanAfter, 59);
    assert.equal(res1.triggeredInsanity, 'temporary');
    assert.equal(res1.intCheckResult?.success, true);
    assert.equal(res1.boutOfMadness?.symptom.id, 'violence');
    assert.equal(res1.investigator.condition.insanityState, 'bout_of_madness');

    // Second SAN loss on same day: raw 8 -> total daily loss 6 + 8 = 14 >= 13 => Indefinite Insanity!
    const res2 = resolveSanCheck(
      res1.investigator,
      { lossOnSuccess: '1', lossOnFailure: '1D10', reason: '再度冲击' },
      { rng: createSeqRng([5, 7, 8, 1, 4]) } // roll 75 > 59 fail, loss 8, bout 1 (amnesia) for 4 rounds
    );
    assert.equal(res2.triggeredInsanity, 'indefinite');
    assert.equal(res2.investigator.condition.insanityState, 'indefinite');

    // Elastic SAN mitigation factor (0.5): SAN fumble inflicts max(1D10)=10 -> mitigated to 5
    const freshInv = resetDailySanTracker(inv);
    const mitigated = resolveSanCheck(
      freshInv,
      {
        lossOnSuccess: '0',
        lossOnFailure: '1D10',
        reason: '弹性缓释测试',
        mitigationFactor: 0.5,
      },
      { rng: createSeqRng([0, 0, 9, 9]) } // roll 100 fumble => raw 10 * 0.5 = 5; INT roll 99 fails => no temp insanity
    );
    assert.equal(mitigated.rawSanLost, 10);
    assert.equal(mitigated.finalSanLost, 5);
    assert.equal(mitigated.triggeredInsanity, 'none');
  });
});

describe('CoC 7th Investigator Creation, Validation & JSON Roundtrip', () => {
  it('rolls valid attributes, validates budgets, builds sheet, and roundtrips JSON', () => {
    const rolled = rollInvestigatorAttributes();
    for (const key of ['STR', 'CON', 'SIZ', 'DEX', 'APP', 'INT', 'POW', 'EDU'] as const) {
      assert.ok(rolled.attributes[key] >= 15 && rolled.attributes[key] <= 90);
    }
    assert.ok(rolled.luck >= 15 && rolled.luck <= 90);

    const draft = makeSampleDraft();
    const validation = validateCharacterCreationDraft(draft);
    assert.equal(validation.valid, true, validation.errors.join('; '));
    assert.equal(validation.summary?.occupationPointsRemaining, 0);
    assert.equal(validation.summary?.interestPointsRemaining, 0);

    const sheet = buildInvestigatorSheet(draft);
    assert.equal(sheet.derived.hpMax, 12);
    assert.equal(sheet.derived.mpMax, 13);
    assert.equal(sheet.derived.san, 65);
    assert.equal(sheet.derived.mov, 8);
    assert.equal(sheet.derived.db, '0');
    assert.equal(sheet.derived.build, 0);
    assert.equal(sheet.skills['spot_hidden'], 70);
    assert.equal(sheet.skills['dodge'], 65);

    const json = exportInvestigatorSheetJson(sheet);
    const restored = importInvestigatorSheetJson(json);
    assert.deepEqual(restored, sheet);

    // Rejects overspent interest points & mythos allocation
    const invalidDraft: CharacterCreationDraft = {
      ...draft,
      interestSkillPoints: {
        ...draft.interestSkillPoints,
        cthulhu_mythos: 10,
      },
    };
    const badCheck = validateCharacterCreationDraft(invalidDraft);
    assert.equal(badCheck.valid, false);
    assert.ok(badCheck.errors.some((e) => e.includes('克苏鲁神话')));
  });
});
