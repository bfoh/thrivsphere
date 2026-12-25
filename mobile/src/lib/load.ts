import { useFocusEffect } from "expo-router";
import * as React from "react";
import { AppState } from "react-native";
import { ApiError, useApi } from "./api";

/**
 * One screen's worth of data, held in memory only and never saved to the phone.
 *
 * Read again whenever the screen is returned to. What is already showing stays
 * while that happens, and if it fails.
 */
export function useLoad<T>(path: string) {
  const api = useApi();
  const [data, setData] = React.useState<T | null>(null);
  const [error, setError] = React.useState<ApiError | null>(null);
  const [refreshing, setRefreshing] = React.useState(false);
  const turn = React.useRef(0);

  const load = React.useCallback(async () => {
    const mine = ++turn.current;
    try {
      const next = await api.get<T>(path);
      // A slower, earlier answer must not replace a later one.
      if (mine !== turn.current) return;
      setData(next);
      setError(null);
    } catch (err) {
      if (mine === turn.current) setError(err as ApiError);
    }
  }, [api, path]);

  useFocusEffect(
    React.useCallback(() => {
      void load();
      const sub = AppState.addEventListener("change", (s) => void (s === "active" && load()));
      return () => {
        turn.current++;
        sub.remove();
      };
    }, [load])
  );

  const refresh = React.useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  return { data, error, refreshing, refresh };
}
