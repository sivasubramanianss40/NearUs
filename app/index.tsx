import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { supabase } from '@/services/supabase';
import { colors } from '@/theme/tokens';

export default function Index() {
  const [destination, setDestination] = useState<'/(auth)/sign-in' | '/(tabs)' | null>(null);
  useEffect(() => {
    if (!supabase) { setDestination('/(auth)/sign-in'); return; }
    let active = true;
    supabase.auth.getSession().then(({ data }) => { if (active) setDestination(data.session ? '/(tabs)' : '/(auth)/sign-in'); })
      .catch(() => { if (active) setDestination('/(auth)/sign-in'); });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => { if (active) setDestination(session ? '/(tabs)' : '/(auth)/sign-in'); });
    return () => { active = false; listener.subscription.unsubscribe(); };
  }, []);
  if (!destination) return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}><ActivityIndicator color={colors.accent} /></View>;
  return <Redirect href={destination} />;
}
