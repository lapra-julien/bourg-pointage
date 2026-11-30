// Configuration de Bourg Pointage — valeurs publiques, conçues pour être embarquées dans l'appli.
//
// V1 (2026-11-30) : pas encore de projet Supabase dédié (sa création demande une action
// sur le compte de l'utilisateur). L'état du jeu publié par le MJ est donc lu depuis
// un fichier JSON statique publié avec le site : state.json.
// Le format de state.json EST le futur schéma Supabase (voir ../supabase/schema.sql) :
// le jour où le projet Supabase « bourg-pointage » existe, il suffira de renseigner
// SUPABASE_URL / SUPABASE_ANON_KEY ci-dessous et de basculer STATE_SOURCE sur "supabase"
// (le chargeur d'état dans app.js sait déjà lire les deux formes : un objet unique
// équivalent à la ligne `game_state` + les listes `residents`, `missions`, `apartes`).
window.APP_CONFIG = {
  STATE_SOURCE: "json", // "json" (V1) -> "supabase" (migration)
  STATE_URL: "state.json",
  SUPABASE_URL: "", // ex. "https://xxxx.supabase.co" — à remplir à la migration
  SUPABASE_ANON_KEY: "", // clé anon publique du projet Supabase — à remplir à la migration
  APP_URL: "" // ex. "https://lapra-julien.github.io/bourg-pointage/" — après publication GitHub Pages
};
