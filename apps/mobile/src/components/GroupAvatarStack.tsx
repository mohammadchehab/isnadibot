import type { OrchestrationBot } from "@isnadi/contracts";
import { View } from "react-native";

import { BotAvatarView, seededBlobAvatar, type BotAvatarState } from "./BotAvatarView";

/**
 * Group chat avatar, matching the web roster's GroupMemberStack: two members
 * on a diagonal, or three huddled with the third in front.
 * Without members the group falls back to a single seeded blob.
 */
export function GroupAvatarStack(props: {
  readonly bots: ReadonlyArray<OrchestrationBot>;
  readonly seed: string;
  /** Outer box edge in px; each member avatar is ~68% of it. */
  readonly size: number;
  readonly state?: BotAvatarState;
}) {
  // Three or more members huddle: two side by side at the back, the third in
  // front between them. Two members sit on a diagonal.
  const huddle = props.bots.length >= 3;
  const members = props.bots.slice(0, huddle ? 3 : 2);
  const avatarSize = Math.round(props.size * (huddle ? 0.5 : 0.68));
  const frontSize = Math.round(props.size * 0.54);

  const placement = (index: number) => {
    if (!huddle) {
      return index === 0 ? { left: 0, top: 0 } : { bottom: 0, right: 0, zIndex: 10 };
    }

    if (index === 0) return { left: 0, top: 0 };

    if (index === 1) return { right: 0, top: 0 };

    return { bottom: 0, left: (props.size - frontSize) / 2, zIndex: 10 };
  };

  if (members.length === 0) {
    return (
      <View style={{ height: props.size, width: props.size }}>
        <BotAvatarView
          avatar={seededBlobAvatar(props.seed)}
          size={props.size}
          state={props.state}
        />
      </View>
    );
  }

  return (
    <View style={{ height: props.size, width: props.size }}>
      {members.map((bot, index) => (
        <View key={bot.id} style={{ position: "absolute", ...placement(index) }}>
          <BotAvatarView
            avatar={bot.avatar ?? seededBlobAvatar(bot.id)}
            size={huddle && index === 2 ? frontSize : avatarSize}
            state={props.state}
          />
        </View>
      ))}
    </View>
  );
}
