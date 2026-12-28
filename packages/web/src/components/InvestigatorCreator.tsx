import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Dices,
  Download,
  FileSpreadsheet,
  Info,
  Loader2,
  Search,
  Sparkles,
  Upload,
  UserCheck,
  Wand2,
} from 'lucide-react';
import {
  COC7_OCCUPATIONS,
  COC7_SKILLS,
  computeInitialDerivedStats,
  computeSkillBase,
  type AttributeKey,
  type Attributes,
  type CharacterCreationDraft,
  type Coc7SkillDef,
  type PublicModuleSummary,
} from '@coc-kp/shared';
import { api } from '../api/client';
import type { ThemeMode } from '../hooks/useTheme';
import { ThemeToggleButton } from './ThemeToggleButton';
import {
  ATTRIBUTE_META,
  SKILL_CATEGORY_LABELS,
  buildDraftAllocationsFromFinalSkills,
  computeDraftBudgets,
  computeFinalSkillsFromDraft,
  createExportedCharacterPayload,
  getOccupationById,
  getSkillNameZh,
  parseImportedCharacterJson,
  rollAllAttributes,
  rollAttribute,
} from '../utils/coc7';

interface InvestigatorCreatorProps {
  module: PublicModuleSummary;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onBack: () => void;
  onCreated: (payload: {
    draft: CharacterCreationDraft;
    cinemaCombatEnabled: boolean;
  }) => Promise<void>;
}

type CreationMode = 'wizard' | 'quick';

const DEFAULT_ATTRIBUTES: Attributes = {
  STR: 50,
  CON: 55,
  SIZ: 60,
  DEX: 55,
  APP: 50,
  INT: 65,
  POW: 60,
  EDU: 70,
};

export function InvestigatorCreator({
  module,
  theme,
  onToggleTheme,
  onBack,
  onCreated,
}: InvestigatorCreatorProps) {
  const [mode, setMode] = useState<CreationMode>('wizard');
  const [guideOpen, setGuideOpen] = useState(true);
  const [rollingServer, setRollingServer] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [gender, setGender] = useState('');
  const [age, setAge] = useState(28);
  const [residence, setResidence] = useState(module.playerCreationGuide.defaultResidence ?? '');
  const [birthplace, setBirthplace] = useState('');
  const [occupationId, setOccupationId] = useState<string>(COC7_OCCUPATIONS[0]!.id);
  const [attributes, setAttributes] = useState<Attributes>(DEFAULT_ATTRIBUTES);
  const [luck, setLuck] = useState(55);
  const [creditRating, setCreditRating] = useState(20);
  const [occPoints, setOccPoints] = useState<Record<string, number>>({});
  const [intPoints, setIntPoints] = useState<Record<string, number>>({});
  const [cinemaCombatEnabled, setCinemaCombatEnabled] = useState(
    module.supportedFeatures.hasCinemaCombatOption
  );

  const [backstory, setBackstory] = useState({
    personalDescription: '',
    ideologyBeliefs: '',
    significantPeople: '',
    meaningfulLocations: '',
    treasuredPossessions: '',
    traits: '',
    injuriesScars: '',
    notes: '',
  });

  // Skill filter
  const [skillSearch, setSkillSearch] = useState('');
  const [skillCategory, setSkillCategory] = useState<'all' | Coc7SkillDef['category']>('all');
  const [onlyOccupationSkills, setOnlyOccupationSkills] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const draft: CharacterCreationDraft = useMemo(
    () => ({
      name: name.trim() || '未命名调查员',
      gender,
      age,
      residence,
      birthplace,
      occupationId,
      attributes,
      luck,
      creditRating,
      occupationSkillPoints: occPoints,
      interestSkillPoints: intPoints,
      backstory,
    }),
    [
      name,
      gender,
      age,
      residence,
      birthplace,
      occupationId,
      attributes,
      luck,
      creditRating,
      occPoints,
      intPoints,
      backstory,
    ]
  );

  const budgets = useMemo(() => computeDraftBudgets(draft), [draft]);
  const derived = useMemo(
    () => computeInitialDerivedStats(attributes, luck, age),
    [attributes, luck, age]
  );
  const finalSkills = useMemo(() => computeFinalSkillsFromDraft(draft), [draft]);
  const occupation = useMemo(() => getOccupationById(occupationId), [occupationId]);
  const occSkillSet = useMemo(() => new Set(occupation.occupationSkills), [occupation]);

  const overBudget = budgets.occRemaining < 0 || budgets.intRemaining < 0;
  const crOutOfRange =
    creditRating < occupation.creditRatingRange[0] ||
    creditRating > occupation.creditRatingRange[1];

  const handleRollAll = async () => {
    setRollingServer(true);
    setError(null);
    try {
      const rolled = await api.rollAttributes();
      setAttributes(rolled.attributes);
      setLuck(rolled.luck);
    } catch {
      const local = rollAllAttributes();
      setAttributes(local.attributes);
      setLuck(local.luck);
    } finally {
      setRollingServer(false);
    }
  };

  const handleRollSingle = (key: AttributeKey) => {
    setAttributes((prev) => ({ ...prev, [key]: rollAttribute(key) }));
  };

  const updateAttribute = (key: AttributeKey, value: number) => {
    const clamped = Math.min(99, Math.max(15, Math.round(value || 15)));
    setAttributes((prev) => ({ ...prev, [key]: clamped }));
  };

  const updateSkillPoint = (pool: 'occ' | 'int', skillId: string, rawValue: number) => {
    const val = Math.max(0, Math.min(99, Math.round(rawValue || 0)));
    const skill = COC7_SKILLS.find((s) => s.id === skillId);
    if (!skill) return;
    const base = computeSkillBase(skill, attributes);
    const other = pool === 'occ' ? (intPoints[skillId] ?? 0) : (occPoints[skillId] ?? 0);
    const maxAdd = Math.max(0, 99 - base - other);
    const clamped = Math.min(val, maxAdd);

    if (pool === 'occ') {
      setOccPoints((prev) => {
        const next = { ...prev };
        if (clamped <= 0) delete next[skillId];
        else next[skillId] = clamped;
        return next;
      });
    } else {
      setIntPoints((prev) => {
        const next = { ...prev };
        if (clamped <= 0) delete next[skillId];
        else next[skillId] = clamped;
        return next;
      });
    }
  };

  /** Quick Entry mode: user directly enters target final value of a skill */
  const updateQuickFinalSkill = (skillId: string, targetValue: number) => {
    if (skillId === 'credit_rating') {
      setCreditRating(Math.max(0, Math.min(99, Math.round(targetValue || 0))));
      return;
    }
    const nextFinal = {
      ...finalSkills,
      [skillId]: Math.max(0, Math.min(99, Math.round(targetValue || 0))),
    };
    const converted = buildDraftAllocationsFromFinalSkills(
      attributes,
      occupationId,
      creditRating,
      nextFinal
    );
    setOccPoints(converted.occupationSkillPoints);
    setIntPoints(converted.interestSkillPoints);
  };

  const handleOccupationChange = (newId: string) => {
    setOccupationId(newId);
    const nextOcc = getOccupationById(newId);
    setCreditRating((prev) =>
      Math.min(nextOcc.creditRatingRange[1], Math.max(nextOcc.creditRatingRange[0], prev))
    );
  };

  const handleExportJson = () => {
    const payload = createExportedCharacterPayload(draft);
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(name.trim() || 'investigator').replace(/[\\/:*?"<>|]/g, '_')}_coc7.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (file: File) => {
    setError(null);
    setImportNotice(null);
    try {
      const text = await file.text();
      const parsed = parseImportedCharacterJson(JSON.parse(text));
      setName(parsed.name);
      setGender(parsed.gender);
      setAge(parsed.age);
      setResidence(parsed.residence);
      setBirthplace(parsed.birthplace);
      setOccupationId(parsed.occupationId);
      setAttributes(parsed.attributes);
      setLuck(parsed.luck);
      setCreditRating(parsed.creditRating);
      setOccPoints(parsed.occupationSkillPoints);
      setIntPoints(parsed.interestSkillPoints);
      setBackstory({
        personalDescription: parsed.backstory.personalDescription ?? '',
        ideologyBeliefs: parsed.backstory.ideologyBeliefs ?? '',
        significantPeople: parsed.backstory.significantPeople ?? '',
        meaningfulLocations: parsed.backstory.meaningfulLocations ?? '',
        treasuredPossessions: parsed.backstory.treasuredPossessions ?? '',
        traits: parsed.backstory.traits ?? '',
        injuriesScars: parsed.backstory.injuriesScars ?? '',
        notes: parsed.backstory.notes ?? '',
      });
      setImportNotice(`已成功导入调查员「${parsed.name}」的档案数据。`);
    } catch (err) {
      setError(err instanceof Error ? `导入失败：${err.message}` : '导入人物卡 JSON 失败');
    }
  };

  const handleSubmit = async () => {
    setError(null);
    if (!name.trim()) {
      setError('请为你的调查员填写姓名。');
      return;
    }
    if (mode === 'wizard' && overBudget) {
      setError('本职技能点或兴趣技能点已超支，请调整分配后再建档（或切换至「已有卡快速录入」模式核对）。');
      return;
    }

    setSubmitting(true);
    try {
      await onCreated({
        draft: {
          ...draft,
          name: name.trim(),
        },
        cinemaCombatEnabled,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : '建档失败，请检查 API 与后端状态');
    } finally {
      setSubmitting(false);
    }
  };

  const filteredSkills = useMemo(() => {
    const q = skillSearch.trim().toLowerCase();
    return COC7_SKILLS.filter((s) => {
      if (s.id === 'cthulhu_mythos' || s.id === 'credit_rating') return false;
      if (onlyOccupationSkills && !occSkillSet.has(s.id)) return false;
      if (skillCategory !== 'all' && s.category !== skillCategory) return false;
      if (!q) return true;
      return (
        s.nameZh.toLowerCase().includes(q) ||
        s.nameEn.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q)
      );
    });
  }, [skillSearch, skillCategory, onlyOccupationSkills, occSkillSet]);

  return (
    <div className="archive-backdrop min-h-screen pb-14 text-[#e4dfd3]">
      {/* Sticky Top Bar */}
      <header className="sticky top-0 z-20 border-b border-[#22303a] bg-[#090d10]/92 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 rounded border border-[#243440] bg-[#0f161b] px-3 py-1.5 text-xs text-[#a5b3bc] transition hover:border-[#c9a66b]/60 hover:text-[#f2ead8]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回大厅
            </button>
            <div>
              <div className="text-[11px] uppercase tracking-wider text-[#c9a66b]">
                CoC 7th 调查员建档中心 · {module.title}
              </div>
              <h1 className="font-narrative text-base font-semibold text-[#f3ead6]">
                建立调查员人物卡
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Dual Mode Switcher */}
            <div className="flex rounded border border-[#273844] bg-[#0b1115] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setMode('wizard')}
                className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 font-medium transition ${
                  mode === 'wizard'
                    ? 'bg-[#c9a66b]/22 text-[#f7e5c2]'
                    : 'text-[#8999a3] hover:text-[#d9d2c4]'
                }`}
              >
                <Wand2 className="h-3.5 w-3.5" />
                规则向导车卡
              </button>
              <button
                type="button"
                onClick={() => setMode('quick')}
                className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 font-medium transition ${
                  mode === 'quick'
                    ? 'bg-[#55b2c2]/22 text-[#cbf2f8]'
                    : 'text-[#8999a3] hover:text-[#d9d2c4]'
                }`}
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                已有卡快速录入
              </button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleImportFile(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded border border-[#293a46] bg-[#10181d] px-3 py-1.5 text-xs text-[#b7c5ce] transition hover:border-[#55b2c2] hover:text-white"
            >
              <Upload className="h-3.5 w-3.5" />
              导入 JSON
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 rounded border border-[#293a46] bg-[#10181d] px-3 py-1.5 text-xs text-[#b7c5ce] transition hover:border-[#c9a66b] hover:text-white"
            >
              <Download className="h-3.5 w-3.5" />
              导出 JSON
            </button>

            <ThemeToggleButton theme={theme} onToggle={onToggleTheme} compact />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-5 pt-6">
        {/* Collapsible L0 Module Player Creation Guide */}
        <section className="archive-panel overflow-hidden rounded-lg border-[#3f3526]">
          <button
            type="button"
            onClick={() => setGuideOpen((v) => !v)}
            className="flex w-full items-center justify-between bg-[#14120d]/90 px-5 py-3 text-left transition hover:bg-[#1a1710]"
          >
            <div className="flex items-center gap-2.5">
              <Info className="h-4 w-4 text-[#c9a66b]" />
              <span className="font-narrative text-sm font-semibold text-[#f3e3c2]">
                《{module.title}》L0 公开车卡须知（零剧透）
              </span>
            </div>
            {guideOpen ? (
              <ChevronUp className="h-4 w-4 text-[#c9a66b]" />
            ) : (
              <ChevronDown className="h-4 w-4 text-[#c9a66b]" />
            )}
          </button>

          {guideOpen && (
            <div className="grid gap-4 border-t border-[#2d271d] px-5 py-4 text-xs md:grid-cols-3">
              <div className="space-y-2 md:col-span-2">
                <div className="text-[11px] uppercase tracking-wider text-[#c9a66b]">
                  公开导语与时代背景
                </div>
                <p className="font-narrative text-sm leading-relaxed text-[#dad4c6]">
                  {module.playerCreationGuide.publicHook}
                </p>
                <p className="leading-relaxed text-[#9caab3]">
                  {module.playerCreationGuide.eraAndSetting}
                </p>
                {module.playerCreationGuide.creationConstraints.length > 0 && (
                  <ul className="space-y-1 pt-1 text-[#c9bca4]">
                    {module.playerCreationGuide.creationConstraints.map((c, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#c9a66b]" />
                        <span>{c}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="space-y-3 rounded border border-[#24323c] bg-[#0b1115] p-3.5">
                {module.playerCreationGuide.recommendedOccupations.length > 0 && (
                  <div>
                    <div className="mb-1.5 text-[11px] font-medium text-[#c9a66b]">推荐职业方向</div>
                    <div className="flex flex-wrap gap-1.5">
                      {module.playerCreationGuide.recommendedOccupations.map((occ) => (
                        <span
                          key={occ}
                          className="rounded border border-[#2c3f4c] bg-[#111a20] px-2 py-0.5 text-[11px] text-[#cfe0e6]"
                        >
                          {occ}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {module.playerCreationGuide.recommendedSkills.length > 0 && (
                  <div>
                    <div className="mb-1.5 text-[11px] font-medium text-[#55b2c2]">推荐技能参考</div>
                    <div className="flex flex-wrap gap-1.5">
                      {module.playerCreationGuide.recommendedSkills.map((sk) => (
                        <span
                          key={sk}
                          className="rounded border border-[#213a42] bg-[#0d1c22] px-2 py-0.5 text-[11px] text-[#a7dce6]"
                        >
                          {getSkillNameZh(sk)}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {importNotice && (
          <div className="rounded border border-[#38e08e]/45 bg-[#0b1f16]/90 px-4 py-2.5 text-xs text-[#a5efc9]">
            {importNotice}
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded border border-[#c43b47]/55 bg-[#280e13]/90 px-4 py-3 text-xs text-[#f8b9bf]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#c43b47]" />
            <span>{error}</span>
          </div>
        )}

        {/* Section 1: Basic Identity + Attributes + Live Derived Stats */}
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Identity & Occupation */}
          <section className="archive-panel space-y-4 rounded-lg p-5 lg:col-span-5">
            <h2 className="font-narrative text-sm font-semibold tracking-wider text-[#efe5cf]">
              一、调查员档案基础信息
            </h2>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs text-[#9fb0ba]">
                  姓名 <span className="text-[#c43b47]">*</span>
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：沈砚 / 周明远"
                  maxLength={60}
                  className="w-full rounded border border-[#293a47] bg-[#0a0f13] px-3 py-2 text-sm text-[#f1eadc] placeholder-[#52626d] outline-none focus:border-[#c9a66b]"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#9fb0ba]">性别</label>
                <input
                  type="text"
                  value={gender}
                  onChange={(e) => setGender(e.target.value)}
                  placeholder="男 / 女 / 其他"
                  maxLength={20}
                  className="w-full rounded border border-[#293a47] bg-[#0a0f13] px-3 py-2 text-xs text-[#e8e3d8] placeholder-[#52626d] outline-none focus:border-[#c9a66b]"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#9fb0ba]">年龄（影响 MOV）</label>
                <input
                  type="number"
                  min={15}
                  max={90}
                  value={age}
                  onChange={(e) => setAge(Math.min(90, Math.max(15, Number(e.target.value) || 28)))}
                  className="w-full rounded border border-[#293a47] bg-[#0a0f13] px-3 py-2 font-mono-dossier text-xs text-[#e8e3d8] outline-none focus:border-[#c9a66b]"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#9fb0ba]">常住地</label>
                <input
                  type="text"
                  value={residence}
                  onChange={(e) => setResidence(e.target.value)}
                  placeholder="选填"
                  maxLength={80}
                  className="w-full rounded border border-[#293a47] bg-[#0a0f13] px-3 py-2 text-xs text-[#e8e3d8] placeholder-[#52626d] outline-none focus:border-[#c9a66b]"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#9fb0ba]">出生地</label>
                <input
                  type="text"
                  value={birthplace}
                  onChange={(e) => setBirthplace(e.target.value)}
                  placeholder="选填"
                  maxLength={80}
                  className="w-full rounded border border-[#293a47] bg-[#0a0f13] px-3 py-2 text-xs text-[#e8e3d8] placeholder-[#52626d] outline-none focus:border-[#c9a66b]"
                />
              </div>
            </div>

            {/* Occupation Selector */}
            <div className="border-t border-[#1e2c35] pt-4">
              <label className="mb-1.5 block text-xs font-medium text-[#c9a66b]">
                职业模板（CoC 7th · 16 种标准职业）
              </label>
              <select
                value={occupationId}
                onChange={(e) => handleOccupationChange(e.target.value)}
                className="w-full rounded border border-[#2d404e] bg-[#0a1014] px-3 py-2 text-sm text-[#f1eadc] outline-none focus:border-[#c9a66b]"
              >
                {COC7_OCCUPATIONS.map((occ) => (
                  <option key={occ.id} value={occ.id}>
                    {occ.nameZh} ({occ.nameEn})
                  </option>
                ))}
              </select>

              <div className="mt-2.5 rounded border border-[#22313b] bg-[#0b1115] p-3 text-xs">
                <p className="leading-relaxed text-[#b5c1c9]">{occupation.description}</p>
                <div className="mt-2 flex flex-wrap gap-2 font-mono-dossier text-[11px]">
                  <span className="rounded bg-[#152028] px-2 py-0.5 text-[#d9bc86]">
                    本职点：{occupation.pointFormulaLabel}
                  </span>
                  <span className="rounded bg-[#152028] px-2 py-0.5 text-[#8ccad6]">
                    信用范围：{occupation.creditRatingRange[0]}~{occupation.creditRatingRange[1]}
                  </span>
                  {occupation.freeChoiceSlots > 0 && (
                    <span className="rounded bg-[#152028] px-2 py-0.5 text-[#98d8b7]">
                      自由本职槽 +{occupation.freeChoiceSlots}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* Attributes & Live Derived Stats */}
          <section className="archive-panel space-y-4 rounded-lg p-5 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-narrative text-sm font-semibold tracking-wider text-[#efe5cf]">
                二、主属性与派生数值
              </h2>
              <button
                type="button"
                onClick={handleRollAll}
                disabled={rollingServer}
                className="inline-flex items-center gap-1.5 rounded border border-[#c9a66b]/70 bg-[#c9a66b]/18 px-3.5 py-1.5 text-xs font-semibold text-[#f7e6c4] transition hover:bg-[#c9a66b]/30 disabled:opacity-50"
              >
                {rollingServer ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Dices className="h-3.5 w-3.5" />
                )}
                一键标准掷骰（3D6×5 / (2D6+6)×5）
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {ATTRIBUTE_META.map((attr) => {
                const val = attributes[attr.key];
                return (
                  <div
                    key={attr.key}
                    className="rounded border border-[#24343f] bg-[#0b1115] p-3 transition hover:border-[#3c5362]"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="font-mono-dossier text-xs font-bold text-[#c9a66b]">
                          {attr.key}
                        </span>
                        <span className="ml-1.5 text-xs text-[#b7c4cc]">{attr.labelZh}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRollSingle(attr.key)}
                        className="rounded p-1 text-[#788a96] transition hover:bg-[#17232b] hover:text-[#e4c68b]"
                        title={`重掷 ${attr.key} (${attr.formulaText})`}
                      >
                        <Dices className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="mt-2 flex items-center gap-1.5">
                      <input
                        type="number"
                        min={15}
                        max={99}
                        step={5}
                        value={val}
                        onChange={(e) => updateAttribute(attr.key, Number(e.target.value))}
                        className="w-full rounded border border-[#263844] bg-[#080c0f] px-2 py-1 text-center font-mono-dossier text-base font-bold text-[#f3ece0] outline-none focus:border-[#c9a66b]"
                      />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between font-mono-dossier text-[10px] text-[#70818c]">
                      <span>{attr.formulaText}</span>
                      <span>
                        ½:{Math.floor(val / 2)} · ⅕:{Math.floor(val / 5)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Luck + Derived Stats Bar */}
            <div className="grid grid-cols-2 gap-2.5 border-t border-[#1e2c35] pt-4 sm:grid-cols-4 lg:grid-cols-7">
              <div className="rounded border border-[#3a3122] bg-[#14110b] p-2.5 text-center">
                <div className="text-[10px] text-[#c9a66b]">幸运 LUCK</div>
                <input
                  type="number"
                  min={15}
                  max={99}
                  value={luck}
                  onChange={(e) => setLuck(Math.min(99, Math.max(15, Number(e.target.value) || 50)))}
                  className="mt-1 w-full rounded border border-[#3b3222] bg-[#0a0806] py-0.5 text-center font-mono-dossier text-sm font-bold text-[#f7e3bb] outline-none focus:border-[#c9a66b]"
                />
              </div>

              <DerivedBadge label="生命 HP" value={`${derived.hpMax}`} tone="crimson" />
              <DerivedBadge label="魔法 MP" value={`${derived.mpMax}`} tone="cyan" />
              <DerivedBadge label="初始 SAN" value={`${derived.san}`} tone="gold" />
              <DerivedBadge label="移动 MOV" value={`${derived.mov}`} tone="neutral" />
              <DerivedBadge label="伤害加值 DB" value={derived.db} tone="neutral" />
              <DerivedBadge label="体格 Build" value={`${derived.build}`} tone="neutral" />
            </div>

            {/* Credit Rating Row */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-[#24343f] bg-[#0b1115] px-4 py-3">
              <div>
                <div className="text-xs font-medium text-[#e4dfd3]">
                  信用评级 (Credit Rating)
                  <span className="ml-2 font-mono-dossier text-[11px] text-[#8da2ae]">
                    推荐范围 {occupation.creditRatingRange[0]}~{occupation.creditRatingRange[1]}
                  </span>
                </div>
                <p className="text-[11px] text-[#7c8d98]">
                  信用评级消耗本职技能点，决定调查员的资产水平与社会体面度。
                </p>
              </div>
              <div className="flex items-center gap-2">
                {crOutOfRange && (
                  <span className="rounded border border-[#c9a66b]/45 bg-[#c9a66b]/10 px-2 py-0.5 text-[10px] text-[#e6c88d]">
                    超出职业建议区间
                  </span>
                )}
                <input
                  type="number"
                  min={0}
                  max={99}
                  value={creditRating}
                  onChange={(e) =>
                    setCreditRating(Math.min(99, Math.max(0, Number(e.target.value) || 0)))
                  }
                  className="w-20 rounded border border-[#2d404d] bg-[#080c0f] px-2.5 py-1 text-center font-mono-dossier text-sm font-bold text-[#f3ead8] outline-none focus:border-[#c9a66b]"
                />
              </div>
            </div>
          </section>
        </div>

        {/* Section 2: Skill Point Allocation */}
        <section className="archive-panel space-y-4 rounded-lg p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-narrative text-sm font-semibold tracking-wider text-[#efe5cf]">
                三、技能分配 · {mode === 'wizard' ? '规则向导模式（实时点数核算）' : '已有卡快速录入（直接填入最终技能值）'}
              </h2>
              <p className="mt-0.5 text-xs text-[#83949f]">
                {mode === 'wizard'
                  ? '为本职技能与个人兴趣技能分配加点，系统自动叠加 CoC 7th 基础值并校验超支。'
                  : '直接照抄外部已车好的人物卡终值，系统自动按规则拆算为本职与兴趣加点草稿。'}
              </p>
            </div>

            {/* Live Budget Counters */}
            <div className="flex flex-wrap items-center gap-3 font-mono-dossier text-xs">
              <div
                className={`rounded border px-3 py-1.5 ${
                  budgets.occRemaining < 0
                    ? 'border-[#c43b47] bg-[#2a0e13] text-[#ff9aa3]'
                    : 'border-[#c9a66b]/45 bg-[#15120c] text-[#ebd2a0]'
                }`}
              >
                本职点：已用 {budgets.occSpent} / {budgets.occMax}（剩 {budgets.occRemaining}）
              </div>
              <div
                className={`rounded border px-3 py-1.5 ${
                  budgets.intRemaining < 0
                    ? 'border-[#c43b47] bg-[#2a0e13] text-[#ff9aa3]'
                    : 'border-[#55b2c2]/45 bg-[#0c181d] text-[#a9e3ee]'
                }`}
              >
                兴趣点：已用 {budgets.intSpent} / {budgets.intMax}（剩 {budgets.intRemaining}）
              </div>
            </div>
          </div>

          {overBudget && (
            <div className="flex items-center gap-2 rounded border border-[#c43b47]/55 bg-[#260d11]/85 px-3.5 py-2 text-xs text-[#f6b7bd]">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#c43b47]" />
              <span>
                当前点数分配超出标准 CoC 7th 预算（本职余 {budgets.occRemaining}，兴趣余{' '}
                {budgets.intRemaining}）。
                {mode === 'quick'
                  ? ' 快速录入模式下仍允许提交（若后端校验允许），建议核对总点数。'
                  : ' 请下调部分技能加点直至剩余点数 ≥ 0。'}
              </span>
            </div>
          )}

          {/* Filter Toolbar */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#697a86]" />
              <input
                type="text"
                value={skillSearch}
                onChange={(e) => setSkillSearch(e.target.value)}
                placeholder="搜索技能中文/英文名..."
                className="w-full rounded border border-[#24343f] bg-[#0a0f13] py-1.5 pl-8 pr-3 text-xs text-[#e5dfd2] placeholder-[#566772] outline-none focus:border-[#c9a66b]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {(['all', 'investigation', 'social', 'knowledge', 'action', 'combat', 'technical'] as const).map(
                (cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSkillCategory(cat)}
                    className={`rounded border px-2.5 py-1 text-[11px] transition ${
                      skillCategory === cat
                        ? 'border-[#c9a66b]/70 bg-[#c9a66b]/18 text-[#f5e3be]'
                        : 'border-[#23323d] bg-[#0c1216] text-[#8d9ca6] hover:text-[#dfe5e9]'
                    }`}
                  >
                    {cat === 'all' ? '全部' : SKILL_CATEGORY_LABELS[cat]}
                  </button>
                )
              )}
            </div>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#24343f] bg-[#0b1115] px-2.5 py-1 text-[11px] text-[#c7d1d7]">
              <input
                type="checkbox"
                checked={onlyOccupationSkills}
                onChange={(e) => setOnlyOccupationSkills(e.target.checked)}
                className="accent-[#c9a66b]"
              />
              仅看本职技能
            </label>
          </div>

          {/* Skills Grid */}
          <div className="grid max-h-[420px] gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
            {filteredSkills.map((skill) => {
              const base = computeSkillBase(skill, attributes);
              const occAdd = occPoints[skill.id] ?? 0;
              const intAdd = intPoints[skill.id] ?? 0;
              const total = finalSkills[skill.id] ?? base;
              const isOcc = occSkillSet.has(skill.id);

              return (
                <div
                  key={skill.id}
                  className={`flex items-center justify-between gap-2 rounded border px-3 py-2 text-xs ${
                    isOcc
                      ? 'border-[#4a3e29] bg-[#14120c]/90'
                      : 'border-[#202e38] bg-[#0b1014]/90'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-medium text-[#eae4d7]">{skill.nameZh}</span>
                      {isOcc && (
                        <span className="shrink-0 rounded bg-[#c9a66b]/20 px-1 py-0.2 text-[9px] text-[#e6c788]">
                          本职
                        </span>
                      )}
                    </div>
                    <div className="font-mono-dossier text-[10px] text-[#6d7e89]">
                      基础 {base} · 终值{' '}
                      <span className={total > base ? 'font-bold text-[#e5c98e]' : ''}>
                        {total}
                      </span>{' '}
                      ({Math.floor(total / 2)}/{Math.floor(total / 5)})
                    </div>
                  </div>

                  {mode === 'wizard' ? (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <div className="flex flex-col items-center">
                        <span className="text-[9px] text-[#b49a6c]">本职+</span>
                        <input
                          type="number"
                          min={0}
                          max={99 - base}
                          value={occAdd}
                          onChange={(e) => updateSkillPoint('occ', skill.id, Number(e.target.value))}
                          className="w-12 rounded border border-[#352f23] bg-[#080c0f] py-0.5 text-center font-mono-dossier text-xs text-[#f0dca8] outline-none focus:border-[#c9a66b]"
                        />
                      </div>
                      <div className="flex flex-col items-center">
                        <span className="text-[9px] text-[#6caab7]">兴趣+</span>
                        <input
                          type="number"
                          min={0}
                          max={99 - base}
                          value={intAdd}
                          onChange={(e) => updateSkillPoint('int', skill.id, Number(e.target.value))}
                          className="w-12 rounded border border-[#223942] bg-[#080c0f] py-0.5 text-center font-mono-dossier text-xs text-[#9de1ed] outline-none focus:border-[#55b2c2]"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="text-[10px] text-[#788a95]">终值</span>
                      <input
                        type="number"
                        min={base}
                        max={99}
                        value={total}
                        onChange={(e) => updateQuickFinalSkill(skill.id, Number(e.target.value))}
                        className="w-14 rounded border border-[#29404b] bg-[#080c0f] py-1 text-center font-mono-dossier text-xs font-bold text-[#b8edf6] outline-none focus:border-[#55b2c2]"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Section 3: Backstory & Submit */}
        <section className="archive-panel space-y-4 rounded-lg p-5">
          <h2 className="font-narrative text-sm font-semibold tracking-wider text-[#efe5cf]">
            四、背景档案与开团偏好（选填）
          </h2>

          <div className="grid gap-3.5 md:grid-cols-2">
            <BackstoryField
              label="形象与气质描述"
              value={backstory.personalDescription}
              onChange={(v) => setBackstory((b) => ({ ...b, personalDescription: v }))}
              placeholder="外貌特征、衣着习惯、给人的第一印象..."
            />
            <BackstoryField
              label="思想与信念"
              value={backstory.ideologyBeliefs}
              onChange={(v) => setBackstory((b) => ({ ...b, ideologyBeliefs: v }))}
              placeholder="坚信的准则、信仰或执念..."
            />
            <BackstoryField
              label="重要之人"
              value={backstory.significantPeople}
              onChange={(v) => setBackstory((b) => ({ ...b, significantPeople: v }))}
              placeholder="亲友、导师、亏欠或牵挂的人..."
            />
            <BackstoryField
              label="宝贵之物 / 个人特质"
              value={backstory.treasuredPossessions}
              onChange={(v) => setBackstory((b) => ({ ...b, treasuredPossessions: v }))}
              placeholder="随身携带的纪念物、怪癖或伤疤..."
            />
            <div className="md:col-span-2">
              <BackstoryField
                label="背景补充备注"
                value={backstory.notes}
                onChange={(v) => setBackstory((b) => ({ ...b, notes: v }))}
                placeholder="给守秘人参考的个人经历与行动动机（不影响规则数值）..."
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#1e2c35] pt-4">
            <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs text-[#c5d0d7]">
              <input
                type="checkbox"
                checked={cinemaCombatEnabled}
                onChange={(e) => setCinemaCombatEnabled(e.target.checked)}
                className="h-4 w-4 accent-[#c9a66b]"
              />
              <span>
                <strong className="text-[#f1e4c6]">启用电影化战斗模式</strong>
                <span className="ml-1.5 text-[#7e8f9a]">
                  （杂兵冲突以叙事节奏快速推进，关键头目战仍严格执行 CoC 7th 回合检定）
                </span>
              </span>
            </label>

            <button
              type="button"
              onClick={handleSubmit}
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded border border-[#c9a66b] bg-[#c9a66b]/24 px-6 py-2.5 text-sm font-semibold text-[#fbf0d8] shadow-[0_0_24px_rgba(201,166,107,0.18)] transition hover:bg-[#c9a66b]/35 disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  正在封存档案并连接守秘人开局...
                </>
              ) : (
                <>
                  <UserCheck className="h-4 w-4" />
                  封存调查员档案并开团
                  <Sparkles className="h-3.5 w-3.5 text-[#e4c485]" />
                </>
              )}
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}

function DerivedBadge({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: 'crimson' | 'cyan' | 'gold' | 'neutral';
}) {
  const toneClass =
    tone === 'crimson'
      ? 'border-[#5c232a] bg-[#1a0d10] text-[#f29aa3]'
      : tone === 'cyan'
        ? 'border-[#20424d] bg-[#0b181d] text-[#96dce8]'
        : tone === 'gold'
          ? 'border-[#4a3e28] bg-[#16120b] text-[#f0d59a]'
          : 'border-[#23333d] bg-[#0b1115] text-[#d5dfe5]';

  return (
    <div className={`flex flex-col justify-center rounded border p-2.5 text-center ${toneClass}`}>
      <div className="text-[10px] opacity-80">{label}</div>
      <div className="mt-1 font-mono-dossier text-base font-bold">{value}</div>
    </div>
  );
}

function BackstoryField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (val: string) => void;
  placeholder: string;
}) {
  return (
    <div>
      <label className="mb-1 block text-xs text-[#9fb0ba]">{label}</label>
      <textarea
        rows={2}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full resize-none rounded border border-[#24343f] bg-[#0a0f13] px-3 py-2 text-xs leading-relaxed text-[#e5dfd2] placeholder-[#52626d] outline-none focus:border-[#c9a66b]"
      />
    </div>
  );
}
