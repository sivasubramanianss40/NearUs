import type { ReactNode } from 'react';
import { ModernButton } from '@/components/ui/Primitives';

type Props = { children: ReactNode; onPress: () => void; loading?: boolean; disabled?: boolean; variant?: 'primary' | 'quiet' };

export function PrimaryButton({ children, onPress, loading = false, disabled = false, variant = 'primary' }: Props) {
  return (
    <ModernButton
      label={typeof children === 'string' ? children : 'Continue'}
      onPress={onPress}
      loading={loading}
      disabled={disabled}
      variant={variant === 'quiet' ? 'secondary' : 'primary'}
    />
  );
}
