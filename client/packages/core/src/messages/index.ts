import { defineMessages } from "@hummingbird/ui";
import { en } from "./en";
import { zhTW } from "./zh-TW";
import { zhSG } from "./zh-SG";
import { ja } from "./ja";
import { ru } from "./ru";
import { vi } from "./vi";
import { fr } from "./fr";
import { de } from "./de";

export const { t, useT } = defineMessages(en, { "zh-TW": zhTW, "zh-SG": zhSG, ja, ru, vi, fr, de });
export type MessageKey = keyof typeof en;
