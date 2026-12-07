import { defineMessages } from "../lib/i18n";
import { de } from "./de";
import { en } from "./en";
import { fr } from "./fr";
import { ja } from "./ja";
import { ru } from "./ru";
import { vi } from "./vi";
import { zhTW } from "./zh-TW";
import { zhSG } from "./zh-SG";

// Admin dashboard catalog. `useT` in components, `t` in callbacks and non-React code.
export const { t, useT } = defineMessages(en, { "zh-TW": zhTW, "zh-SG": zhSG, ja, ru, vi, fr, de });
export type MessageKey = keyof typeof en;
