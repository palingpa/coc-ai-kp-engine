import { Moon, Sun } from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';

interface ThemeToggleButtonProps {
  theme: ThemeMode;
  onToggle: () => void;
  compact?: boolean;
}

export function ThemeToggleButton({ theme, onToggle, compact = false }: ThemeToggleButtonProps) {
  const isLight = theme === 'light';

  return (
    <button
      type="button"
      onClick={onToggle}
      className={`inline-flex items-center gap-1.5 rounded border border-[#24343f] bg-[#0f161b] text-xs text-[#a5b3bc] transition hover:border-[#c9a66b]/65 hover:text-[#efe6d2] ${
        compact ? 'px-2.5 py-1.5' : 'px-3 py-2'
      }`}
      title={isLight ? '切换至夜间档案局皮肤' : '切换至日间档案室皮肤'}
      aria-label={isLight ? '切换至夜间皮肤' : '切换至日间皮肤'}
    >
      {isLight ? (
        <Moon className="h-3.5 w-3.5 text-[#c9a66b]" />
      ) : (
        <Sun className="h-3.5 w-3.5 text-[#c9a66b]" />
      )}
      <span>{isLight ? '夜间' : '日间'}</span>
    </button>
  );
}
