import { router } from "expo-router";
import { openBrowserAsync } from "expo-web-browser";
import { Image, View } from "react-native";
import { SITE, STAND_IN } from "@/lib/config";
import { NOT_CLINICAL } from "@/lib/help";
import { setProved } from "@/lib/proof";
import { useSession } from "@/lib/session";
import { Button, Page, TextButton, Words } from "@/ui/kit";

export default function Welcome() {
  const { pretend } = useSession();
  return (
    <Page>
      <View style={{ alignItems: "center", paddingTop: 28, paddingBottom: 12 }}>
        <Image source={require("../../../assets/logo.png")} style={{ width: 270, height: 64 }} resizeMode="contain" accessibilityLabel="ThriveSphere" />
      </View>
      <Words kind="title" style={{ textAlign: "center", fontSize: 30, lineHeight: 38 }}>Your sessions, in one private place</Words>
      <Words style={{ textAlign: "center", marginBottom: 14 }}>Join your video sessions and see what's coming up. For adults aged 18 and over.</Words>
      <Button label="Sign in" onPress={() => router.push("/sign-in")} />
      <Button label="Create an account" tone="plain" onPress={() => router.push("/sign-up")} />
      <View style={{ flexDirection: "row", justifyContent: "center", gap: 26, marginTop: 6 }}>
        <TextButton label="Privacy" onPress={() => void openBrowserAsync(`${SITE}/privacy`)} />
        <TextButton label="Terms" onPress={() => void openBrowserAsync(`${SITE}/terms`)} />
      </View>
      <Words kind="small" style={{ textAlign: "center", marginTop: 6 }}>{NOT_CLINICAL}</Words>
      {__DEV__ && STAND_IN && (
        <View style={{ gap: 8, marginTop: 20 }}>
          <Words kind="small" style={{ textAlign: "center" }}>Development: made-up people</Words>
          {["cara", "nia", "hazel", "rowan", "sol"].map((n) => <Button key={n} tone="plain" label={`Be ${n}`} onPress={() => {
            setProved(true);
            pretend?.(n);
          }} />)}
        </View>
      )}
    </Page>
  );
}
