import { Tabs } from "expo-router";
import * as React from "react";
import { Text } from "react-native";
import { colour, font } from "@/lib/theme";
import { Icon, type IconName } from "./Icon";

/** The bar along the bottom, the same on both sides of the app. */
export function AppTabs({ tabs }: { tabs: { name: string; title: string; icon: IconName }[] }) {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colour.navy,
        tabBarInactiveTintColor: "#5d6f87",
        // One line in a bar of one height, so it grows a little and then shrinks to fit rather than being cut off.
        tabBarLabel: ({ color, children }) => <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.3} style={{ fontFamily: font.strong, fontSize: 11.5, color: String(color) }}>{children}</Text>,
        tabBarStyle: { backgroundColor: colour.white, borderTopColor: colour.line },
        sceneStyle: { backgroundColor: colour.warmWhite },
      }}
    >
      {tabs.map((t) => (
        <Tabs.Screen key={t.name} name={t.name} options={{ title: t.title, tabBarIcon: ({ color }) => <Icon name={t.icon} size={24} color={String(color)} /> }} />
      ))}
    </Tabs>
  );
}
