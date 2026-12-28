import { useEffect, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { verifyAndUnlockProtectMyLove } from '@/services/protectMyLove';

type Operator = '+' | '−' | '×' | '÷';

type CalculatorDisguiseProps = {
  userId?: string | null;
  onUnlocked: () => void;
};

function formatResult(num: number): string {
  if (!Number.isFinite(num)) return 'Error';
  // Clean floating point noise (e.g., 0.1 + 0.2 -> 0.3)
  const rounded = parseFloat(num.toPrecision(12));
  const str = String(rounded);
  if (str.length <= 12) return str;
  return rounded.toExponential(6).replace(/\.?0+e/, 'e');
}

function compute(a: number, b: number, op: Operator): number {
  switch (op) {
    case '+': return a + b;
    case '−': return a - b;
    case '×': return a * b;
    case '÷': return b === 0 ? NaN : a / b;
  }
}

/**
 * Full-screen working dark Calculator disguise used while "Protect my love" is ON.
 * Contains zero NearUs branding or passcode hints. Entering the exact secret number
 * and tapping "=" silently turns off "Protect my love" and restores NearUs.
 */
export function CalculatorDisguise({ userId, onUnlocked }: CalculatorDisguiseProps) {
  const insets = useSafeAreaInsets();
  const [display, setDisplay] = useState('0');
  const [expression, setExpression] = useState('');
  const [storedValue, setStoredValue] = useState<number | null>(null);
  const [operator, setOperator] = useState<Operator | null>(null);
  const [resetNext, setResetNext] = useState(false);

  // Prevent Android hardware Back button from escaping the disguise.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      BackHandler.exitApp();
      return true;
    });
    return () => sub.remove();
  }, []);

  const handleClear = () => {
    setDisplay('0');
    setExpression('');
    setStoredValue(null);
    setOperator(null);
    setResetNext(false);
  };

  const handleBackspace = () => {
    if (resetNext || display === 'Error') {
      setDisplay('0');
      setResetNext(false);
      return;
    }
    if (display.length <= 1 || (display.length === 2 && display.startsWith('-'))) {
      setDisplay('0');
    } else {
      setDisplay(display.slice(0, -1));
    }
  };

  const handleDigit = (digit: string) => {
    if (display === 'Error' || resetNext) {
      setDisplay(digit);
      setResetNext(false);
      return;
    }
    if (display === '0') {
      setDisplay(digit);
      return;
    }
    if (display.replace(/[-.]/g, '').length >= 12) return;
    setDisplay(display + digit);
  };

  const handleDecimal = () => {
    if (display === 'Error' || resetNext) {
      setDisplay('0.');
      setResetNext(false);
      return;
    }
    if (!display.includes('.')) {
      setDisplay(`${display}.`);
    }
  };

  const handleToggleSign = () => {
    if (display === '0' || display === 'Error') return;
    setDisplay(display.startsWith('-') ? display.slice(1) : `-${display}`);
  };

  const handlePercent = () => {
    if (display === 'Error') return;
    const val = parseFloat(display);
    if (!Number.isFinite(val)) return;
    setDisplay(formatResult(val / 100));
    setResetNext(true);
  };

  const handleOperator = (nextOp: Operator) => {
    if (display === 'Error') return;
    const current = parseFloat(display);
    if (!Number.isFinite(current)) return;

    if (storedValue !== null && operator && !resetNext) {
      const nextVal = compute(storedValue, current, operator);
      const formatted = formatResult(nextVal);
      if (formatted === 'Error') {
        handleClear();
        setDisplay('Error');
        return;
      }
      setStoredValue(nextVal);
      setDisplay(formatted);
      setExpression(`${formatted} ${nextOp}`);
    } else {
      setStoredValue(current);
      setExpression(`${formatResult(current)} ${nextOp}`);
    }
    setOperator(nextOp);
    setResetNext(true);
  };

  const handleEquals = () => {
    const rawEntered = display;

    // Secret unlock check: only when a plain number was typed with no pending operator.
    if (operator === null && /^\d{4,12}$/.test(rawEntered)) {
      void verifyAndUnlockProtectMyLove(rawEntered).then((unlocked) => {
        if (unlocked) {
          handleClear();
          onUnlocked();
        }
      });
      setExpression('');
      setResetNext(true);
      return;
    }

    if (storedValue === null || !operator || display === 'Error') {
      setResetNext(true);
      return;
    }
    const current = parseFloat(display);
    const result = compute(storedValue, current, operator);
    const formatted = formatResult(result);
    setExpression(`${formatResult(storedValue)} ${operator} ${formatResult(current)} =`);
    setDisplay(formatted);
    setStoredValue(null);
    setOperator(null);
    setResetNext(true);
  };

  const clearLabel = display === '0' && storedValue === null ? 'AC' : 'C';
  const displayFontSize = display.length > 10 ? 42 : display.length > 7 ? 54 : 68;

  const renderKey = (
    label: string,
    onPress: () => void,
    variant: 'digit' | 'util' | 'op' | 'eq' = 'digit',
    wide = false,
  ) => {
    const isActiveOp = variant === 'op' && operator === label && resetNext;
    return (
      <Pressable
        key={label}
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        style={({ pressed }) => [
          styles.key,
          wide && styles.keyWide,
          variant === 'digit' && styles.keyDigit,
          variant === 'util' && styles.keyUtil,
          variant === 'op' && (isActiveOp ? styles.keyOpActive : styles.keyOp),
          variant === 'eq' && styles.keyEq,
          pressed && styles.keyPressed,
        ]}
      >
        <Text
          allowFontScaling={false}
          style={[
            styles.keyText,
            variant === 'util' && styles.keyTextUtil,
            variant === 'op' && (isActiveOp ? styles.keyTextOpActive : styles.keyTextOp),
            variant === 'eq' && styles.keyTextEq,
            wide && styles.keyTextWide,
          ]}
        >
          {label}
        </Text>
      </Pressable>
    );
  };

  return (
    <View
      style={[
        styles.root,
        {
          paddingTop: Math.max(insets.top + 16, 28),
          paddingBottom: Math.max(insets.bottom + 20, 28),
        },
      ]}
    >
      <StatusBar style="light" />

      {/* Display area */}
      <View style={styles.displayArea}>
        <Text style={styles.expressionText} numberOfLines={1} adjustsFontSizeToFit>
          {expression}
        </Text>
        <Text
          style={[styles.displayText, { fontSize: displayFontSize }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.5}
        >
          {display}
        </Text>
      </View>

      {/* Standard 5x4 keypad */}
      <View style={styles.pad}>
        <View style={styles.row}>
          {renderKey(clearLabel, handleClear, 'util')}
          {renderKey('⌫', handleBackspace, 'util')}
          {renderKey('%', handlePercent, 'util')}
          {renderKey('÷', () => handleOperator('÷'), 'op')}
        </View>
        <View style={styles.row}>
          {renderKey('7', () => handleDigit('7'))}
          {renderKey('8', () => handleDigit('8'))}
          {renderKey('9', () => handleDigit('9'))}
          {renderKey('×', () => handleOperator('×'), 'op')}
        </View>
        <View style={styles.row}>
          {renderKey('4', () => handleDigit('4'))}
          {renderKey('5', () => handleDigit('5'))}
          {renderKey('6', () => handleDigit('6'))}
          {renderKey('−', () => handleOperator('−'), 'op')}
        </View>
        <View style={styles.row}>
          {renderKey('1', () => handleDigit('1'))}
          {renderKey('2', () => handleDigit('2'))}
          {renderKey('3', () => handleDigit('3'))}
          {renderKey('+', () => handleOperator('+'), 'op')}
        </View>
        <View style={styles.row}>
          {renderKey('±', handleToggleSign)}
          {renderKey('0', () => handleDigit('0'))}
          {renderKey('.', handleDecimal)}
          {renderKey('=', handleEquals, 'eq')}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000000',
    paddingHorizontal: 18,
    justifyContent: 'flex-end',
    zIndex: 800,
    elevation: 800,
  },
  displayArea: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'flex-end',
    paddingHorizontal: 10,
    paddingBottom: 24,
    gap: 8,
  },
  expressionText: {
    color: '#8E8E93',
    fontSize: 22,
    fontWeight: '400',
    fontVariant: ['tabular-nums'],
    minHeight: 28,
  },
  displayText: {
    color: '#FFFFFF',
    fontWeight: '300',
    fontVariant: ['tabular-nums'],
    letterSpacing: -1,
  },
  pad: {
    gap: 12,
  },
  row: {
    flexDirection: 'row',
    gap: 12,
  },
  key: {
    flex: 1,
    aspectRatio: 1,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyWide: {
    flex: 2,
    aspectRatio: undefined,
    alignItems: 'flex-start',
    paddingLeft: 32,
  },
  keyDigit: {
    backgroundColor: '#1C1C1E',
  },
  keyUtil: {
    backgroundColor: '#2C2C2E',
  },
  keyOp: {
    backgroundColor: '#3A3A3C',
  },
  keyOpActive: {
    backgroundColor: '#FFFFFF',
  },
  keyEq: {
    backgroundColor: '#FF9F0A',
  },
  keyPressed: {
    opacity: 0.72,
  },
  keyText: {
    color: '#FFFFFF',
    fontSize: 30,
    fontWeight: '400',
  },
  keyTextUtil: {
    color: '#F2F2F7',
    fontSize: 24,
    fontWeight: '500',
  },
  keyTextOp: {
    color: '#FF9F0A',
    fontSize: 34,
    fontWeight: '400',
  },
  keyTextOpActive: {
    color: '#FF9F0A',
    fontSize: 34,
    fontWeight: '500',
  },
  keyTextEq: {
    color: '#FFFFFF',
    fontSize: 34,
    fontWeight: '500',
  },
  keyTextWide: {
    textAlign: 'left',
  },
});
