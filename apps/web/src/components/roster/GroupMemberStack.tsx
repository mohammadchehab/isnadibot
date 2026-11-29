import { cn } from "../../lib/utils";
import { BotAvatarView } from "./BotAvatarView";
import { groupBotMembers } from "./roster.logic";
import type { Bot, Group } from "./types";

export function GroupMemberStack({
  group,
  bots,
  sizeClassName = "size-6",
  className,
}: {
  readonly group: Group;
  readonly bots: ReadonlyArray<Bot>;
  readonly sizeClassName?: string;
  readonly className?: string;
}) {
  const groupBots = groupBotMembers(group, bots)
    .filter((bot) => bot.archivedAt === null)
    .sort((a, b) => {
      if (a.id === group.bossBotId) return -1;

      if (b.id === group.bossBotId) return 1;

      return 0;
    });

  // Three or more members huddle: two side by side at the back, the third in
  // front between them. Two members sit on a diagonal.
  const huddle = groupBots.length >= 3;

  const placement = huddle
    ? [
        "size-1/2 start-0 top-0",
        "size-1/2 end-0 top-0",
        "bottom-0 start-1/2 z-10 size-27/50 -translate-x-1/2 rtl:translate-x-1/2",
      ]
    : ["size-17/25 start-0 top-0", "size-17/25 bottom-0 end-0 z-10"];

  return (
    <div className={cn("relative inline-flex shrink-0", sizeClassName, className)}>
      {groupBots.slice(0, placement.length).map((bot, index) => (
        <BotAvatarView
          key={bot.id}
          avatar={bot.avatar}
          name={bot.name}
          className={cn("absolute", placement[index])}
        />
      ))}
    </div>
  );
}
