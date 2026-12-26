import type { RefObject } from 'react';
import type { Ionicons } from '@expo/vector-icons';
import type { ReturnKeyTypeOptions, TextInput } from 'react-native';
import { FocusInput } from '@/components/ui/Primitives';

type Props = {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  icon?: keyof typeof Ionicons.glyphMap;
  helperText?: string;
  inputRef?: RefObject<TextInput>;
  secureTextEntry?: boolean;
  keyboardType?: 'default' | 'email-address';
  autoCapitalize?: 'none' | 'sentences';
  autoComplete?: 'email' | 'password' | 'new-password' | 'name' | 'off';
  returnKeyType?: ReturnKeyTypeOptions;
  onSubmitEditing?: () => void;
  maxLength?: number;
};

export function AuthField(props: Props) {
  return <FocusInput {...props} autoCorrect={false} />;
}
