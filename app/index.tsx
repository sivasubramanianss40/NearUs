import { Redirect, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { supabase } from '@/services/supabase';
import { readCachedAccount } from '@/services/sessionCache';
import { colors } from '@/theme/tokens';

const WELCOME_ROUTE = '/(auth)/welcome' as unknown as Href;
const HOME_ROUTE = '/(tabs)' as unknown as Href;

export default function Index() {
  const [resolvedRoute, setResolvedRoute] = useState<Href | null>(null);

  useEffect(() => {
    if (!supabase) {
      setResolvedRoute(WELCOME_ROUTE);
      return;
    }
    let active = true;

    const resolve = async () => {
      try {
        const { data } = await supabase!.auth.getSession();
        if (!active) return;
        setResolvedRoute(data.session ? HOME_ROUTE : WELCOME_ROUTE);
      } catch {
        // Stay connected offline if cached account state exists.
        const cached = await readCachedAccount();
        if (active) setResolvedRoute(cached ? HOME_ROUTE : WELCOME_ROUTE);
      }
    };

    const timeout = setTimeout(() => {
      if (!active) return;
      void readCachedAccount().then((cached) => {
        if (active) setResolvedRoute((prev) => prev ?? (cached ? HOME_ROUTE : WELCOME_ROUTE));
      });
    }, 3500);

    void resolve();
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (session) setResolvedRoute(HOME_ROUTE);
      else if (event === 'SIGNED_OUT') setResolvedRoute(WELCOME_ROUTE);
    });
    return () => {
      active = false;
      clearTimeout(timeout);
      listener.subscription.unsubscribe();
    };
  }, []);

  if (!resolvedRoute) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={colors.accent} size="small" />
      </View>
    );
  }
  return <Redirect href={resolvedRoute} />;
}
