import type { Message } from "@hummingbird/ui";
import type { en } from "./en";

export const fr: { [K in keyof typeof en]: Message } = {
  cameraNeedsHttps: "La caméra nécessite HTTPS (ou l’option insecure-origin de Chrome)",
  cameraDenied: "Accès à la caméra refusé",
  cameraNotFound: "Aucune caméra trouvée",
  cameraBusy: "Caméra utilisée par une autre app",
  cameraFailed: "Caméra indisponible",
  flipCamera: "Changer de caméra",
  cameraStarting: "Démarrage de la caméra",
  notUrl: "Ce n’est pas une URL",
  noPairingAddress: "Le lien ne contient pas d’adresse d’association",
  useWs: "Utilisez un lien d’association http(s):// ou ws(s)://",
  noCredentials: "L’adresse ne doit pas contenir d’identifiants",
  unexpectedQuery: "Paramètres ou fragment inattendus",
  badPath: "Format attendu : /control/<key> ou /device/<key>",
  badKey: "La clé doit faire 32 caractères hexadécimaux",
  masterNotSlave: "Ceci est une adresse de maître, pas d’esclave",
  slaveNotMaster: "Ceci est une adresse d’esclave, pas de maître",
  update: "Mettre à jour",
  updateHint: "Nouvelle version prête — touchez pour recharger",
};
