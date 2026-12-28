import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Plug,
  Save,
  Server,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  PublicLlmConfigView,
  TestLlmConnectionResponse,
  ToolMode,
  UpdateLlmConfigRequest,
} from '@coc-kp/shared';
import { api, ApiError } from '../api/client';

interface ApiSettingsModalProps {
  open: boolean;
  onClose: () => void;
  currentConfig: PublicLlmConfigView | null;
  onSaved: (config: PublicLlmConfigView) => void;
}

const PROVIDER_PRESETS = [
  {
    id: 'openai',
    label: 'OpenAI 官方',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o',
    toolMode: 'auto' as ToolMode,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    toolMode: 'auto' as ToolMode,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-3.7-sonnet',
    toolMode: 'auto' as ToolMode,
  },
  {
    id: 'local',
    label: '本地兼容端',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:14b',
    toolMode: 'structured_tags' as ToolMode,
  },
];

const TOOL_MODE_OPTIONS: ReadonlyArray<{
  value: ToolMode;
  title: string;
  desc: string;
}> = [
  {
    value: 'auto',
    title: '自动兼容（推荐）',
    desc: '自动识别中转站能力；原生 Tool Calling 失败时无缝降级至结构化标签，防国内中转站报错。',
  },
  {
    value: 'native_tools',
    title: '原生 Tool Calling',
    desc: '强制使用 OpenAI 标准 tools 参数，适合官方端或完整兼容 Function Calling 的模型。',
  },
  {
    value: 'structured_tags',
    title: '结构化标签兜底',
    desc: '纯文本双段式标签协议，零 tools 依赖，适合老旧中转站、推理模型或本地开源模型。',
  },
];

export function ApiSettingsModal({
  open,
  onClose,
  currentConfig,
  onSaved,
}: ApiSettingsModalProps) {
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [kpModel, setKpModel] = useState('gpt-4o');
  const [companionModel, setCompanionModel] = useState('');
  const [summarizerModel, setSummarizerModel] = useState('');
  const [toolMode, setToolMode] = useState<ToolMode>('auto');
  const [temperature, setTemperature] = useState(0.75);
  const [timeoutMs, setTimeoutMs] = useState(90000);
  const [maxTokens, setMaxTokens] = useState(2400);
  const [stateSyncIntervalTurns, setStateSyncIntervalTurns] = useState(10);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<TestLlmConnectionResponse | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSaveNotice(null);
    setTestResult(null);
    setApiKey('');
    setShowKey(false);
    if (currentConfig) {
      setBaseUrl(currentConfig.baseUrl || 'https://api.openai.com/v1');
      setKpModel(currentConfig.kpModel || 'gpt-4o');
      setCompanionModel(currentConfig.companionModel || '');
      setSummarizerModel(currentConfig.summarizerModel || '');
      setToolMode(currentConfig.toolMode || 'auto');
      setTemperature(currentConfig.temperature ?? 0.75);
      setTimeoutMs(currentConfig.timeoutMs ?? 90000);
      setMaxTokens(currentConfig.maxTokens ?? 2400);
      setStateSyncIntervalTurns(currentConfig.stateSyncIntervalTurns ?? 10);
    }
  }, [open, currentConfig]);

  if (!open) return null;

  const buildPayload = (): UpdateLlmConfigRequest => {
    const payload: UpdateLlmConfigRequest = {
      baseUrl: baseUrl.trim(),
      kpModel: kpModel.trim(),
      companionModel: companionModel.trim() || undefined,
      summarizerModel: summarizerModel.trim() || undefined,
      toolMode,
      temperature,
      timeoutMs,
      maxTokens,
      stateSyncIntervalTurns,
    };
    if (apiKey.trim()) {
      payload.apiKey = apiKey.trim();
    }
    return payload;
  };

  const handleSave = async () => {
    setError(null);
    setSaveNotice(null);
    if (!baseUrl.trim()) {
      setError('请填写 API Base URL');
      return;
    }
    if (!kpModel.trim()) {
      setError('请填写主 KP 模型名称');
      return;
    }
    if (!currentConfig?.configured && !apiKey.trim()) {
      setError('首次配置请输入 API Key');
      return;
    }

    setSaving(true);
    try {
      const updated = await api.updateSettings(buildPayload());
      onSaved(updated);
      setApiKey('');
      setSaveNotice('档案局通讯链路配置已安全持久化至本地。');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '保存配置失败');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setError(null);
    setTestResult(null);
    if (!baseUrl.trim() || !kpModel.trim()) {
      setError('测试前请先填写 Base URL 与主 KP 模型名');
      return;
    }
    setTesting(true);
    try {
      const res = await api.testSettings(buildPayload());
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        error: err instanceof Error ? err.message : '连接测试异常',
      });
    } finally {
      setTesting(false);
    }
  };

  const applyPreset = (preset: (typeof PROVIDER_PRESETS)[number]) => {
    setBaseUrl(preset.baseUrl);
    setKpModel(preset.defaultModel);
    setToolMode(preset.toolMode);
    setTestResult(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="archive-panel relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border-[#3a3122]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#24323c] bg-[#0b1014]/90 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded border border-[#c9a66b]/40 bg-[#c9a66b]/10 text-[#c9a66b]">
              <Server className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-narrative text-lg font-semibold tracking-wide text-[#efe6d2]">
                API 通讯终端配置
              </h2>
              <p className="text-xs text-[#8997a1]">
                支持 OpenAI 兼容协议、国内中转站与本地推理端 · 密钥仅存于本机数据库
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1.5 text-[#8c9aa4] transition hover:bg-[#1a252d] hover:text-[#efe6d2]"
            aria-label="关闭设置"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Quick Presets */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium uppercase tracking-widest text-[#c9a66b]">
                快捷预设填充
              </span>
              {currentConfig?.configured && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#38e08e]/35 bg-[#38e08e]/10 px-2.5 py-0.5 font-mono-dossier text-[11px] text-[#38e08e]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#38e08e]" />
                  已配置 ({currentConfig.apiKeyMasked})
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {PROVIDER_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className="rounded border border-[#253540] bg-[#10171c] px-3 py-2 text-left text-xs transition hover:border-[#c9a66b]/60 hover:bg-[#162027]"
                >
                  <div className="font-medium text-[#e5dfd2]">{preset.label}</div>
                  <div className="mt-0.5 truncate font-mono-dossier text-[10px] text-[#7a8b96]">
                    {preset.defaultModel}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Base URL & Key */}
          <div className="grid gap-4 sm:grid-cols-1">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#c8d0d6]">
                接口地址 (Base URL)
              </label>
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.openai.com/v1"
                className="w-full rounded border border-[#283945] bg-[#0a0f13] px-3.5 py-2.5 font-mono-dossier text-sm text-[#e8e3d8] placeholder-[#52626d] outline-none transition focus:border-[#c9a66b]"
              />
            </div>

            <div>
              <label className="mb-1.5 flex items-center justify-between text-xs font-medium text-[#c8d0d6]">
                <span>API Key</span>
                {currentConfig?.configured && (
                  <span className="font-mono-dossier text-[11px] text-[#7d8d98]">
                    当前已保存：{currentConfig.apiKeyMasked}（留空则沿用原密钥）
                  </span>
                )}
              </label>
              <div className="relative">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={
                    currentConfig?.configured
                      ? '输入新密钥以覆盖，或留空保持不变'
                      : 'sk-...'
                  }
                  className="w-full rounded border border-[#283945] bg-[#0a0f13] py-2.5 pl-3.5 pr-11 font-mono-dossier text-sm text-[#e8e3d8] placeholder-[#52626d] outline-none transition focus:border-[#c9a66b]"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#7b8c97] transition hover:text-[#e5dfd2]"
                  title={showKey ? '隐藏密钥' : '显示密钥'}
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>

          {/* Models */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[#c8d0d6]">
                <Sparkles className="h-3.5 w-3.5 text-[#c9a66b]" />
                主 KP 模型名称（必填）
              </label>
              <input
                type="text"
                value={kpModel}
                onChange={(e) => setKpModel(e.target.value)}
                placeholder="gpt-4o / deepseek-chat / claude-3-7-sonnet"
                className="w-full rounded border border-[#283945] bg-[#0a0f13] px-3.5 py-2.5 font-mono-dossier text-sm text-[#e8e3d8] placeholder-[#52626d] outline-none transition focus:border-[#c9a66b]"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#9fb0ba]">
                队友代理副模型（可选）
              </label>
              <input
                type="text"
                value={companionModel}
                onChange={(e) => setCompanionModel(e.target.value)}
                placeholder="留空复用主模型"
                className="w-full rounded border border-[#24343f] bg-[#0a0f13] px-3 py-2 font-mono-dossier text-xs text-[#e2ddd1] placeholder-[#52626d] outline-none transition focus:border-[#c9a66b]"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#9fb0ba]">
                长团摘要副模型（可选）
              </label>
              <input
                type="text"
                value={summarizerModel}
                onChange={(e) => setSummarizerModel(e.target.value)}
                placeholder="留空复用主模型"
                className="w-full rounded border border-[#24343f] bg-[#0a0f13] px-3 py-2 font-mono-dossier text-xs text-[#e2ddd1] placeholder-[#52626d] outline-none transition focus:border-[#c9a66b]"
              />
            </div>
          </div>

          {/* Tool Mode */}
          <div>
            <label className="mb-2 flex items-center gap-1.5 text-xs font-medium text-[#c8d0d6]">
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#c9a66b]" />
              指令解析协议 (Tool Mode)
            </label>
            <div className="grid gap-2.5 sm:grid-cols-3">
              {TOOL_MODE_OPTIONS.map((opt) => {
                const active = toolMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setToolMode(opt.value)}
                    className={`rounded border p-3 text-left transition ${
                      active
                        ? 'border-[#c9a66b] bg-[#c9a66b]/12 text-[#f4e8cd]'
                        : 'border-[#22313b] bg-[#0d1317] text-[#a5b2ba] hover:border-[#374c5b]'
                    }`}
                  >
                    <div className="text-xs font-semibold">{opt.title}</div>
                    <p className="mt-1 text-[11px] leading-relaxed text-[#82929c]">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sampling Controls */}
          <div className="grid gap-4 rounded border border-[#202d36] bg-[#0b1014] p-4 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="text-[#b8c4cc]">叙事温度 (Temperature)</span>
                <span className="font-mono-dossier text-[#c9a66b]">{temperature.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={temperature}
                onChange={(e) => setTemperature(Number(e.target.value))}
                className="w-full accent-[#c9a66b]"
              />
              <div className="mt-1 flex justify-between text-[10px] text-[#667681]">
                <span>严谨推演 0.0</span>
                <span>平衡 0.75</span>
                <span>狂想 1.5</span>
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="text-[#b8c4cc]">单回合最大输出 (Max Tokens)</span>
                <span className="font-mono-dossier text-[#c9a66b]">{maxTokens}</span>
              </div>
              <input
                type="number"
                min={512}
                max={16384}
                step={128}
                value={maxTokens}
                onChange={(e) => setMaxTokens(Math.min(16384, Math.max(512, Number(e.target.value) || 2400)))}
                className="w-full rounded border border-[#283945] bg-[#090d10] px-3 py-1.5 font-mono-dossier text-sm text-[#e8e3d8] outline-none focus:border-[#c9a66b]"
              />
            </div>

            <label className="text-xs sm:col-span-2">
              单次请求超时 · {timeoutMs / 1000} 秒（推理较慢时可调高）
              <input type="range" min={5000} max={300000} step={5000} value={timeoutMs}
                onChange={(e) => setTimeoutMs(Number(e.target.value))}
                className="mt-2 block w-full accent-[var(--brass)]" />
            </label>

            <div className="border-t border-[#1c2831] pt-3.5 sm:col-span-2">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[#d5dce0]">自动状态同步频率（轮）</span>
                <div className="flex items-center gap-1.5">
                  {[
                    { value: 0, label: '仅手动' },
                    { value: 5, label: '每 5 轮' },
                    { value: 10, label: '每 10 轮' },
                    { value: 20, label: '每 20 轮' },
                  ].map((preset) => (
                    <button
                      key={preset.value}
                      type="button"
                      onClick={() => setStateSyncIntervalTurns(preset.value)}
                      className={`rounded border px-2 py-0.5 text-[10px] transition ${
                        stateSyncIntervalTurns === preset.value
                          ? 'border-[#c9a66b] bg-[#c9a66b]/20 text-[#f5e3be]'
                          : 'border-[#24343f] bg-[#0e151a] text-[#8d9ea8] hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={stateSyncIntervalTurns}
                    onChange={(e) => {
                      const raw = Number(e.target.value);
                      setStateSyncIntervalTurns(
                        Number.isFinite(raw) ? Math.min(50, Math.max(0, Math.round(raw))) : 10
                      );
                    }}
                    className="w-16 rounded border border-[#283945] bg-[#090d10] px-2 py-0.5 text-center font-mono-dossier text-xs text-[#e8e3d8] outline-none focus:border-[#c9a66b]"
                  />
                </div>
              </div>
              <p className="text-[11px] leading-relaxed text-[#7c8e99]">
                定期交由副模型静默核对时间、背包物品与线索板，减少主 KP 遗漏（设为{' '}
                <span className="font-mono-dossier text-[#c9a66b]">0</span> 表示仅手动同步）。
              </p>
            </div>
          </div>

          {/* Connection Test Result */}
          {testResult && (
            <div
              className={`rounded border p-3.5 text-xs ${
                testResult.ok
                  ? 'border-[#38e08e]/40 bg-[#0b1d15]/80 text-[#b7f4d3]'
                  : 'border-[#c43b47]/50 bg-[#260d11]/80 text-[#f5b4ba]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-medium">
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${
                      testResult.ok
                        ? 'bg-[#38e08e] shadow-[0_0_8px_#38e08e]'
                        : 'bg-[#c43b47] shadow-[0_0_8px_#c43b47]'
                    }`}
                  />
                  <span>{testResult.ok ? '链路连通测试通过' : '链路连接失败'}</span>
                </div>
                <div className="flex items-center gap-3 font-mono-dossier text-[11px]">
                  <span>延迟 {testResult.latencyMs} ms</span>
                  {testResult.modelResponded && <span>模型 {testResult.modelResponded}</span>}
                  {typeof testResult.nativeToolsSupported === 'boolean' && (
                    <span
                      className={`rounded px-1.5 py-0.5 ${
                        testResult.nativeToolsSupported
                          ? 'bg-[#38e08e]/20 text-[#38e08e]'
                          : 'bg-[#c9a66b]/20 text-[#e5c98f]'
                      }`}
                    >
                      {testResult.nativeToolsSupported ? '支持原生 Tools' : '建议自动/标签模式'}
                    </span>
                  )}
                </div>
              </div>
              {testResult.error && (
                <p className="mt-2 font-mono-dossier text-[11px] leading-relaxed text-[#ff9ea7]">
                  {testResult.error}
                </p>
              )}
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded border border-[#c43b47]/50 bg-[#280e13]/85 px-3.5 py-2.5 text-xs text-[#f6b8be]">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#c43b47]" />
              <span>{error}</span>
            </div>
          )}

          {saveNotice && (
            <div className="flex items-center gap-2 rounded border border-[#38e08e]/40 bg-[#0b1f16]/85 px-3.5 py-2.5 text-xs text-[#9cecc2]">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#38e08e]" />
              <span>{saveNotice}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#24323c] bg-[#0b1014]/90 px-6 py-3.5">
          <button
            type="button"
            onClick={handleTest}
            disabled={testing || saving}
            className="inline-flex items-center gap-2 rounded border border-[#37515f] bg-[#111d24] px-4 py-2 text-xs font-medium text-[#b9dce4] transition hover:border-[#55b2c2] hover:bg-[#172831] disabled:opacity-50"
          >
            {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plug className="h-3.5 w-3.5" />}
            测试连接
          </button>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-[#2a3842] px-4 py-2 text-xs text-[#9caab3] transition hover:bg-[#172128] hover:text-[#e5dfd2]"
            >
              关闭
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded border border-[#c9a66b]/80 bg-[#c9a66b]/20 px-4 py-2 text-xs font-semibold text-[#f6e4bc] transition hover:bg-[#c9a66b]/30 disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              保存配置
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
