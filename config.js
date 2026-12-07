// Configuration de Bourg Pointage — valeurs publiques, conçues pour être embarquées dans l'appli.
//
// Depuis le 2026-12-01 : projet Supabase « bourg-pointage » créé (région Tokyo).
// L'état du jeu publié par le MJ est lu depuis la base (tables game_state,
// residents, missions, shop_offers, aparte_scripts) et les écritures du joueur
// partent dans player_inputs / player_state — c'est la boucle MJ bidirectionnelle.
// REPLI AUTOMATIQUE : si Supabase est injoignable, l'appli retombe sur
// state.json (état MJ) + localStorage (état joueur) et ne casse jamais ;
// les écritures en attente sont conservées dans une file locale et
// retentées à l'ouverture suivante (voir app.js, section Supabase).
// La clé ci-dessous est la clé « anon » publique du projet (conçue pour être
// embarquée côté client, accès encadré par les policies RLS).
window.APP_CONFIG = {
  STATE_SOURCE: "supabase", // "supabase" (boucle MJ) — repli auto sur "json" si la base est injoignable
  STATE_URL: "state.json",
  SUPABASE_URL: "https://uqcimnusfjnenzdexdip.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVxY2ltbnVzZmpuZW56ZGV4ZGlwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYwNTAxMDAsImV4cCI6MjExMTYyNjEwMH0.n6pICCzhfeXXeM3NOVU5zc9LFyxzwYWmKGIhl64Pp9o",
  APP_URL: "https://lapra-julien.github.io/bourg-pointage/",
  // Clé publique VAPID du rappel du soir (notifications push,
  // 2026-12-07) — la clé privée ne quitte jamais le serveur d'envoi.
  VAPID_PUBLIC_KEY: "BAEUfxSPLBvgYn3FMdZOefzhBAu1iNUILLESDIWppLwgCC6p5nLl2dZel0aJJ3H-US4RsGy6pPS85asLYlg8SdI"
};
