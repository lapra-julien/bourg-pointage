/* ════════════════════════════════════════════════════════════════════
   BOURG POINTAGE — « L'Aventure du Dojo » (module séparé, V1)
   Ne modifie pas app.js : ce fichier vit à côté, chargé après lui.
   État : bloc `dojo` dans player_state.data (P.dojo), sauvegardé par
   le save() global de l'appli, + copie de secours propre au module
   dans localStorage (restauration si une adoption MJ écrase le bloc).
   Le générateur de plans est dans dojo-gen.js (window.DojoGen).
   ════════════════════════════════════════════════════════════════════ */
(function () {
  "use strict";
  const LS_KEY = "bourgPointage.dojo.v1";
  const ASSETS = "assets/dojo/";
  const $id = function (id) { return document.getElementById(id); };

  /* ── Textes embarqués (contenu préparé à l'avance, spec §10) ── */
  const SCENE_OUVERTURE = [
    ["Narrateur", "Le dojo dort depuis des siècles. La poussière y a des habitudes, et les lanternes n'y brûlent plus."],
    ["Narrateur", "Au centre, sur le cercle gravé, quelqu'un médite. Il ne dort pas. Il attend."],
    ["Courrousinge", "Vous êtes venus."],
    ["Courrousinge", "Ce dojo était le mien. Il l'est encore, à la façon des fantômes : je le hante, je ne le tiens pas."],
    ["Courrousinge", "Sept boules de cristal dorment dans son noir. Une par épreuve. Elles exaucent un vœu, dit-on. Le mien attend depuis des siècles."],
    ["Courrousinge", "Je ne peux pas les toucher. Des mains vivantes, il faut. Les vôtres."],
    ["Courrousinge", "Ramenez-les-moi. Une par une. Prenez le temps qu'il faudra : une épreuve se commence en ceinture blanche."],
    ["Narrateur", "Quelque part dans le noir, une première porte s'éclaire."]
  ];
  const SCENE_VOEU = [
    ["Narrateur", "La septième Boule rejoint les six autres sur le cercle gravé. Sept étoiles, sept lumières — et soudain, le jour s'éteint."],
    ["Narrateur", "Le ciel au-dessus du dojo devient noir comme en pleine nuit. Un faisceau d'or monte des Boules. Quelque chose d'immense ondule entre les nuages."],
    ["Shenron", "VOUS QUI AVEZ RÉUNI LES SEPT BOULES… ÉNONCEZ VOTRE VŒU."],
    ["Courrousinge", "Je veux vivre."],
    ["Courrousinge", "Pas pour frapper encore. Pour enseigner. Et pour demander pardon — avec des lèvres vivantes."],
    ["Shenron", "QU'IL EN SOIT AINSI."],
    ["Narrateur", "La lumière prend le fantôme comme une marée prend le sable. La crinière reste. Le violet spectral s'efface. Sous ses genoux, la pierre est froide — froide, vraiment, pour la première fois depuis des siècles."],
    ["Narrateur", "Sa main se pose à plat sur le sol. Doucement. Elle ne se relèvera plus jamais pour frapper."],
    ["Courrousinge", "…Je respire."],
    ["Courrousinge", "Merci. Demain, je vous attends. Le dojo ouvre à l'aube."]
  ];
  const SCENE_EPILOGUE_A = [
    ["Narrateur", "Le soir venu, il y a une soupe, un riz, un poisson. Rien d'un festin. Tout d'un trésor."],
    ["Courrousinge", "Chaud."],
    ["Courrousinge", "De mon vivant, je mangeais pour devenir fort. Je ne goûtais rien."],
    ["Courrousinge", "Ce soir, je mange parce que c'est bon. C'est… très différent."],
    ["Narrateur", "Il a tout fini. Lentement. Jusqu'au dernier grain de riz."]
  ];
  const SCENE_EPILOGUE_B = [
    ["Narrateur", "Le lendemain, le dojo s'est réveillé avant tout le monde. Quelqu'un balayait les marches."],
    ["Courrousinge", "Des siècles de poussière. Il faudra plusieurs matins."],
    ["Courrousinge", "Ce n'est pas grave. J'ai le temps, maintenant. Tout le temps."],
    ["Narrateur", "Il a ouvert les grandes portes en grand, pour la première fois depuis des siècles. La lumière est entrée comme chez elle."],
    ["Courrousinge", "Le dojo est ouvert."]
  ];
  // Briefings et Conclusions des 7 épreuves (textes livrés le
  // 2026-12-07, briefings-epreuves.md ; voix de Courrousinge,
  // cohérence vérifiée contre fragments-histoire.md). Chaque
  // épreuve s'ouvre sur son Briefing dans la salle centrale (après
  // la scène d'ouverture pour la 1) et se ferme sur sa Conclusion
  // au retour de la Boule ; la Conclusion 7 enchaîne sur « Le vœu ».
  const BRIEFINGS = {
    1: ["La première Boule est celle à une étoile. Elle dort quelque part dans ce dojo, là où les siècles l'ont portée.", "Rien n'a changé ici depuis des siècles. La poussière connaît les chemins mieux que moi.", "Allez lentement. Un dojo se lit comme on apprend un coup : d'abord les pieds, ensuite seulement les mains.", "Et ne méprisez aucune salle, même la plus vide. Les petites pièces gardent parfois ce que les grandes ont perdu."],
    2: ["La Boule à deux étoiles vous attend. Mais le dojo, cette fois, a les pieds dans l'eau.", "Les pierres ont viré au bleu-vert, les couloirs suintent. L'humidité gagne toujours, quand on la laisse faire.", "L'eau use tout : les marches, les armes… et les corps fatigués.", "Avant d'aller chercher le Gardien de cette épreuve, passez par l'eau chaude du bain. On ne traverse pas un fleuve déjà trempé jusqu'aux os."],
    3: ["Trois étoiles, cette fois. Le vieux maître qui m'a offert les Boules disait qu'elles exaucent un vœu. Je ne leur ai jamais rien demandé.", "Le dojo est tombé dans le crépuscule : une lumière violette et orange traverse les shoji, et les lanternes se sont rallumées toutes seules.", "Au crépuscule, on confond l'ombre et le mur, le silence et la menace.", "Alors regardez avant d'entrer. Une salle qui s'éclaire n'oblige pas à y courir."],
    4: ["La Boule à quatre étoiles vous attend là où le jardin a gagné.", "Le lierre couvre les murs, la mousse a pris les dalles. Sans maître, même un dojo retourne à la forêt.", "Ce qui pousse lentement finit par tout couvrir. Il en va de même des blessures qu'on laisse traîner.", "Ne laissez pas les dégâts s'accumuler d'une salle à l'autre. Soignez-vous en chemin : une plaie négligée devient un jour une défaite."],
    5: ["Cinq étoiles. Le dojo s'est couvert d'hiver : bois blanchi, tatami gris-bleu, et la neige, dehors, qui ne fait aucun bruit.", "Le froid engourdit. Il rend les gestes lents et les erreurs lourdes.", "Ne traversez pas tout d'une seule traite. Le retour au chaud fait partie du chemin, comme le repos fait partie de l'entraînement.", "Je connais les longs hivers. Ils finissent. Tous."],
    6: ["La Boule à six étoiles dort dans la forge : pierre noire, braises, et l'odeur du métal chaud.", "On y trempait les armes, autrefois. Une lame se forge en plusieurs fois : on la frappe, on la replonge, on la laisse durcir.", "Si un combat vous dépasse, battez en retraite sans honte. L'Esprit que vous avez entamé gardera ses marques.", "Revenez ensuite, reposés. Le métal ne se brise que lorsqu'on force une seule fois de trop."],
    7: ["La dernière. Sept étoiles.", "Le dojo est revenu à sa première pierre : les cercles gravés, l'or, le blanc, et cette brume que je connais trop bien.", "Au bout de cette épreuve se tient ce qui reste de moi que je n'ai jamais affronté en face. Ma colère, telle qu'elle était le jour de ma mort. Je ne peux pas y aller. Vous, si.", "Préparez tout avant la dernière salle : le bain, l'entraînement, le souffle. Ce qui vous attend là-bas ne se négocie pas, et il ne vous attendra pas moins armés.", "Allez. Et revenez-moi entiers. C'est la seule consigne que je vous donne en tremblant presque."]
  };
  const CONCLUSIONS = {
    1: ["Posez-la là, sur le cercle. …Merci.", "Une étoile. La première de mes colères, revenue à sa place. Il en reste six, égarées comme elle l'était.", "Reposez-vous. La suite attendra que vous soyez prêts — elle m'a attendu des siècles, elle peut attendre vos souffles."],
    2: ["La deuxième. Elle est froide, et elle brille comme au fond d'une source.", "L'eau ne lave pas tout. Je le sais. Mais elle porte loin ce qu'on lui confie — et parfois, elle ramène.", "Une autre partie du dojo s'éveille déjà. Allez quand vous serez secs."],
    3: ["Trois. Posez-la près des autres.", "On m'avait averti, autrefois : un vœu prononcé dans la colère se retourne contre celui qui le prononce. Je n'ai jamais prononcé de vœu dans la colère.", "Je ne commencerai pas. Ni aujourd'hui, ni au jour du septième retour."],
    4: ["Quatre. Plus de la moitié de mon ciel est revenue.", "Je suis mort la main levée, autrefois. Elle a mis des siècles à retomber. Vous, vous me rapportez mes colères une à une, les mains ouvertes.", "Il y a une leçon là-dedans. Je la méditerai en vous attendant."],
    5: ["Cinq. …Pardonnez mon silence. Certaines arrivées demandent un moment avant les mots.", "Des siècles que j'attendais sans compter. Vous êtes en train de me rendre le compte des saisons.", "Deux encore. Le printemps de ce dojo n'est plus une métaphore, et c'est vous qui le portez."],
    6: ["Six. Une seule manque, et déjà le cercle semble moins vide.", "J'ai demandé pardon à cette salle, un soir, à voix haute. Personne n'avait répondu.", "Ce soir, quelqu'un entend. C'est nouveau, après des siècles. Je m'y habitue lentement — comme à tout ce qui compte."],
    7: ["Posez-la près des autres. Doucement. …Voilà.", "Sept colères, revenues une à une, posées en cercle comme au premier jour. Je les regarde en face. Je n'ouvre aucune porte.", "Restez près de moi, maintenant. Ce qui vient ensuite, je veux le prononcer devant des vivants."]
  };
  function courrousingeScene(lines) {
    return lines.map(function (l) { return ["Courrousinge", l]; });
  }
  const FRAGMENTS = {
    1: { titre: "Fragment I — La première poutre", texte: "J'ai levé la première poutre seul, un matin d'hiver. Mes mains ne tremblaient pas. Elles ne tremblaient jamais.\nLes élèves sont venus ensuite, un à un — des jeunes qui croyaient que frapper fort suffisait. Je leur ai appris à frapper juste.\nUn dojo n'est pas un mur ni un toit. C'est une promesse que l'on tient chaque jour, à la même heure, sans témoin.\nJe tiendrai la mienne." },
    2: { titre: "Fragment II — Le tort", texte: "Il était le meilleur de mes élèves. Le seul, peut-être, qui aurait pu me dépasser.\nUn soir, il a contesté une de mes décisions devant les autres. Je ne me souviens plus de ses mots. Je me souviens des miens.\nJe l'ai chassé avant la fin de sa phrase. La porte a claqué plus fort que n'importe quel coup que je lui avais appris.\nJe n'écrirai pas son nom dans ce journal. Je le lui dois. C'est la seule dette que je paie encore." },
    3: { titre: "Fragment III — Les sept boules", texte: "Un vieux maître qui passait par la vallée m'a laissé sept boules de cristal, un soir, sans vouloir de paiement.\n« Sept boules réunies exaucent un vœu, m'a-t-il dit. Mais un vœu prononcé dans la colère se retourne contre celui qui le prononce. »\nJe les ai disposées autour de la salle centrale. Je ne leur ai jamais demandé de vœu. Je m'en suis servi pour méditer : sept sphères lisses, sept colères à regarder en face sans les toucher.\nElles étaient belles, le soir, quand la lumière les traversait. Elles m'apprenaient le calme que je prêchais." },
    4: { titre: "Fragment IV — La main levée", texte: "Je suis mort comme j'avais trop souvent vécu : en colère.\nDes années après son départ, un tournoi, une provocation, un mot de trop — les détails n'ont plus d'importance. Je sais seulement que j'ai levé la main, et que mon cœur s'est arrêté avant qu'elle ne retombe.\nJe suis mort la main levée. Mes élèves m'ont porté, puis ils se sont dispersés. Un dojo sans maître n'est qu'un toit.\nPersonne n'a rangé les boules. Elles ont roulé où le désordre les a portées." },
    5: { titre: "Fragment V — Les siècles", texte: "Je me suis réveillé dans la salle centrale, et je n'ai plus jamais pu la quitter.\nLe monde des vivants glisse entre mes mains. Je ne peux rien saisir, rien déplacer, rien réparer. Je regarde.\nLe dojo, lui, bouge sans moi : les pièces glissent, les passages changent, et les boules dérivent de salle en salle, un peu plus loin à chaque siècle.\nMes élèves sont restés, eux aussi — des échos dans leurs salles, à répéter leurs gardes. Ils éprouvent ceux qui entrent, comme je les éprouvais. Je ne leur en veux pas." },
    6: { titre: "Fragment VI — Le calme", texte: "Le calme ne s'apprend pas comme un coup. Il s'apprend comme on apprend la pluie : en restant dessous assez longtemps.\nMa colère frappe encore, parfois, à la porte de la salle. Je l'entends. Je n'ouvre plus.\nJ'ai demandé pardon à la salle vide, un soir, à voix haute. Personne n'a répondu. C'était déjà beaucoup de l'avoir dit.\nJe médite au centre de mon dojo. Les boules sont loin. Ma main, elle, est enfin retombée." },
    7: { titre: "Fragment VII — L'attente", texte: "Je sais ce que je demanderai aux sept boules, le jour où elles seront réunies devant moi.\nVivre. Pas pour recommencer — pour continuer. Enseigner une dernière fois, sans lever la main. Et si le chemin de mon élève croise un jour le mien, lui demander pardon avec des lèvres vivantes.\nMais je ne peux ni marcher ni saisir. Il me faut des mains vivantes, et un cœur patient pour les guider jusqu'ici.\nUn jour, des pas sonneront dans l'entrée. Je les attends. J'ai appris à attendre." }
  };
  // THÈMES DES 7 DOJOS — identités visuelles VALIDÉES par le
  // joueur (2026-12-07) : des habillages uniquement — mêmes règles
  // de jeu pour les 7 épreuves, seuls palette et décor changent.
  // Aucune mécanique propre à un dojo. La difficulté ne vient que
  // des leviers validés (taille, densité, Force des Esprits,
  // serpentin, détours, géométrie). En V1, le décor de tuiles est
  // celui des Origines pour tous ; chaque thème applique sa teinte
  // d'ambiance par-dessus la carte, et ses tuiles dédiées pourront
  // remplacer celles par défaut sans toucher au moteur :
  // 1 Origines (classique) · 2 Inondé (pierre bleu-vert, reflets
  // d'eau, mousse) · 3 Crépuscule (lumière violette/orangée,
  // lanternes allumées) · 4 Jardin envahi (lierre, gravier, vert
  // profond) · 5 Hiver (bois blanchi, gris-bleu, neige) · 6 Forge
  // (pierre noire, braises, métal) · 7 Originel (pierre ancienne,
  // or et blanc spectral, brume dorée).
  const DOJO_THEMES = [
    { name: "Dojo des Origines", tint: null },
    { name: "Dojo Inondé", tint: "rgba(30,110,120,0.16)" },
    { name: "Dojo du Crépuscule", tint: "rgba(150,70,110,0.12)" },
    { name: "Dojo du Jardin envahi", tint: "rgba(40,110,50,0.14)" },
    { name: "Dojo d'Hiver", tint: "rgba(170,195,220,0.16)" },
    { name: "Dojo de la Forge", tint: "rgba(160,60,20,0.12)" },
    { name: "Dojo Originel", tint: "rgba(200,170,60,0.12)" }
  ];
  // Cadres d'ambiance autour de la carte (validés par le joueur le
  // 2026-12-07, version extra-fine) : pour chaque dojo, le rectangle du
  // « trou » du cadre en fractions de l'image [x, y, largeur, hauteur] —
  // la carte se loge exactement dedans, aucune salle n'est cachée.
  const FRAME_HOLES = {
    1: [0.0794, 0.0819, 0.8413, 0.8356],
    2: [0.0537, 0.0550, 0.8925, 0.8825],
    3: [0.0575, 0.0712, 0.8850, 0.8625],
    4: [0.0612, 0.0631, 0.8775, 0.8750],
    5: [0.1050, 0.1056, 0.7906, 0.7931],
    6: [0.0762, 0.0769, 0.8475, 0.8462],
    7: [0.0881, 0.0887, 0.8237, 0.8231]
  };
  const ROOM_NAMES = {
    entree: "Entrée du dojo", ambiance: "Salle d'ambiance",
    entrainement: "Salle d'entraînement au combat", musculation: "Salle de musculation",
    combat: "Salle de combat", boss: "Salle du Gardien",
    soin: "Le bain chaud", objectif: "Salle de la Boule de cristal"
  };
  const RANK_LABEL = { eleve: "Esprit élève", confirme: "Esprit confirmé", sentinelle: "Sentinelle", gardien: "Gardien du dojo" };
  const AMBIANCE_TILES = ["ambiance"]; // identité Origines (thème 1)

  /* ── État du module ──────────────────────────────────────────── */
  function freshState() {
    return {
      v: 1, updatedAt: 0, seenIntro: false,
      reserve: 0, boules: [], journal: [], fragments: [],
      run: null,
      test: { active: false, stock: 0, boules: [], potinsGagnes: 0, galleryIds: [] },
      sagaDone: false, courrousingeArrivalRequested: false,
      stats: { epreuves: 0, combats: 0, coffres: 0 }
    };
  }
  let S = freshState();

  function loadState() {
    let backup = null;
    try { backup = JSON.parse(localStorage.getItem(LS_KEY) || "null"); } catch (e) { backup = null; }
    const fromP = (typeof P !== "undefined" && P && P.dojo) ? P.dojo : null;
    if (fromP && backup) S = (backup.updatedAt || 0) > (fromP.updatedAt || 0) ? backup : fromP;
    else if (fromP) S = fromP;
    else if (backup) S = backup;
    else S = freshState();
    // Filets de forme (anciennes versions du bloc, champs manquants)
    const f = freshState();
    for (const k of Object.keys(f)) if (S[k] === undefined) S[k] = f[k];
    if (!S.test) S.test = f.test;
    if (typeof P !== "undefined" && P) P.dojo = S;
  }
  function persist() {
    S.updatedAt = Date.now();
    try { localStorage.setItem(LS_KEY, JSON.stringify(S)); } catch (e) {}
    if (typeof P !== "undefined" && P) {
      P.dojo = S;
      if (typeof save === "function") { try { save(); } catch (e) {} }
    }
  }
  function say(msg) { if (typeof toast === "function") toast(msg); }

  /* ── Équipe miroir (résidents Combat, spec §5) ───────────────── */
  function teamResidents() {
    if (typeof MJ === "undefined" || !MJ || !Array.isArray(MJ.residents)) return [];
    return MJ.residents.filter(function (r) { return r && r.axis === "combat" && r.status === "resident"; });
  }
  function teamStats() { return DojoGen.teamStats(Math.max(1, (S.run ? S.run.teamPeak : teamResidents().length) || 1)); }
  function runPvMax() { return teamStats().pvMax + (S.run ? S.run.pvMaxBonus : 0); }
  function runForce() { return teamStats().force + (S.run ? S.run.forceBonus : 0); }
  function activeStock() {
    if (S.run && S.run.test) return S.test.stock;
    return S.reserve;
  }
  function spendPoints(n) {
    if (S.run && S.run.test) S.test.stock = Math.max(0, S.test.stock - n);
    else S.reserve = Math.max(0, S.reserve - n);
  }
  function gainPoints(n) {
    if (S.run && S.run.test) S.test.stock += n;
    else S.reserve += n;
  }
  // Synchronise l'équipe de l'épreuve avec les fiches residents :
  // un arrivant Combat rejoint immédiatement (+30 PV courants de
  // fraîcheur ; si l'équipe grandit, +30 PV max et +6 Force via le
  // pic d'effectif, qui ne redescend jamais).
  function syncTeam(announce) {
    const run = S.run; if (!run) return;
    const now = teamResidents();
    const nowIds = now.map(function (r) { return r.id; });
    const fresh = nowIds.filter(function (id) { return run.teamIds.indexOf(id) < 0; });
    if (fresh.length) {
      const grew = nowIds.length > run.teamPeak;
      if (grew) run.teamPeak = nowIds.length;
      run.pv = Math.min(runPvMax(), run.pv + 30 * fresh.length);
      run.teamIds = nowIds;
      if (announce) {
        const names = now.filter(function (r) { return fresh.indexOf(r.id) >= 0; }).map(function (r) { return r.name; }).join(", ");
        journalAdd("equipe", names + " rejoint l'expédition ! L'équipe souffle un peu (+30 PV).");
        say(names + " rejoint l'équipe !");
      }
      persist();
    }
  }

  function journalAdd(kind, text) {
    S.journal.push({ at: new Date().toISOString(), dojo: S.run ? S.run.dojo : (S.boules.length + 1), kind: kind, text: text });
    if (S.journal.length > 400) S.journal = S.journal.slice(-400);
  }

  /* ── Construction du DOM du module ───────────────────────────── */
  function boulesRowHTML(obtenues, cls) {
    let h = '<div class="dj-boules ' + (cls || "") + '">';
    for (let n = 1; n <= 7; n++) {
      const lit = obtenues.indexOf(n) >= 0;
      h += '<img class="dj-boule' + (lit ? " lit" : "") + '" src="' + ASSETS + "boule-" + n + '.webp" alt="Boule à ' + n + ' étoile(s)">';
    }
    return h + "</div>";
  }

  function buildDOM() {
    if ($id("screen-dojo-aventure")) return;
    const sec = document.createElement("section");
    sec.id = "screen-dojo-aventure";
    sec.className = "screen hidden";
    sec.innerHTML =
      '<div class="dj-wrap">' +
      // En-tête commun
      '<div class="dj-head">' +
      '<button type="button" class="dj-back" id="dj-btn-back">‹ Dojo</button>' +
      '<div class="dj-head-title" id="dj-head-title">Aventure du Dojo</div>' +
      '<div id="dj-head-boules"></div>' +
      "</div>" +
      // Vue TITRE
      '<div id="dj-view-title">' +
      '<div class="dj-titre-img"><img src="' + ASSETS + 'titre.webp" alt="L\'Aventure du Dojo — Les Sept Boules de Cristal"></div>' +
      '<div id="dj-title-actions"></div>' +
      '<div class="dj-title-row">' +
      '<button type="button" class="dj-btn" id="dj-btn-journal">Journal d\'expédition</button>' +
      '<button type="button" class="dj-btn" id="dj-btn-sceaux">Mur des sceaux</button>' +
      "</div>" +
      '<div id="dj-test-zone"></div>' +
      "</div>" +
      // Vue JEU
      '<div id="dj-view-game" class="hidden">' +
      '<div class="dj-hud" id="dj-hud"></div>' +
      '<div class="dj-mapzone">' +
      '<div class="dj-mapframe" id="dj-mapframe"><div class="dj-mapinner" id="dj-mapinner">' +
      '<canvas id="dj-canvas" width="720" height="720"></canvas>' +
      '<canvas id="dj-minimap" width="144" height="144" class="hidden"></canvas>' +
      '<button type="button" class="dj-viewbtn" id="dj-btn-view">Zoom</button>' +
      '<button type="button" class="dj-viewbtn dj-recenter hidden" id="dj-btn-recenter">Recentrer</button>' +
      "</div></div></div>" +
      '<div class="dj-roomcard" id="dj-roomcard"></div>' +
      '<div class="dj-controls">' +
      '<div class="dj-dpad">' +
      '<button type="button" class="dj-dp" data-dir="0,-1" aria-label="Haut">▲</button>' +
      '<button type="button" class="dj-dp" data-dir="-1,0" aria-label="Gauche">◀</button>' +
      '<button type="button" class="dj-dp" data-dir="1,0" aria-label="Droite">▶</button>' +
      '<button type="button" class="dj-dp" data-dir="0,1" aria-label="Bas">▼</button>' +
      "</div>" +
      '<div class="dj-sidebtns">' +
      '<button type="button" class="dj-btn" id="dj-btn-journal2">Journal d\'expédition</button>' +
      '<button type="button" class="dj-btn" id="dj-btn-quit">Quitter</button>' +
      "</div>" +
      "</div>" +
      "</div>" +
      // Vue COMBAT
      '<div id="dj-view-combat" class="hidden"></div>' +
      // Panneau JOURNAL / SCEAUX / SCÈNE (superposé)
      '<div id="dj-panel" class="hidden"></div>' +
      '<div id="dj-scene" class="hidden"></div>' +
      "</div>";
    document.body.appendChild(sec);

    $id("dj-btn-back").addEventListener("click", quitModule);
    $id("dj-btn-quit").addEventListener("click", quitModule);
    $id("dj-btn-journal").addEventListener("click", openJournal);
    $id("dj-btn-journal2").addEventListener("click", openJournal);
    $id("dj-btn-sceaux").addEventListener("click", openSceaux);
    $id("dj-btn-view").addEventListener("click", toggleView);
    $id("dj-btn-recenter").addEventListener("click", recenter);
    $$(".dj-dp").forEach(function (b) {
      b.addEventListener("click", function () {
        const parts = b.getAttribute("data-dir").split(",");
        tryMove(S.run.pos + (parseInt(parts[1], 10) * S.run.map.size) + parseInt(parts[0], 10));
      });
    });
    bindCanvas();
  }
  function $$(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }

  /* ── Bouton d'accès dans l'onglet Dojo ───────────────────────── */
  /* PLACEMENT (demande du joueur, 2026-12-07) : la carte d'entrée
     de l'Aventure se place JUSTE AU-DESSUS du bouton « Pokédex
     Sport » (#lieu-pokedex-btn, dans son conteneur) — et non plus
     tout en bas de l'écran Dojo. Si le bouton Pokédex n'est pas
     encore rendu au moment de l'injection, repli historique
     (appendChild en fin de corps) : le conteneur Pokédex, ajouté
     ensuite par le rendu du lieu, se placera après la carte, et
     les passages suivants (observateur + intervalle) la
     repositionnent explicitement si besoin. */
  function injectButton() {
    if (typeof currentLieu === "undefined" || currentLieu !== "dojo") return;
    const body = $id("lieu-body");
    if (!body) return;
    const dexBtn = $id("lieu-pokedex-btn");
    const dexWrap = dexBtn ? dexBtn.parentNode : null;
    const existing = $id("btn-aventure-dojo");
    if (existing) {
      if (dexWrap && dexWrap.parentNode === body && existing.nextSibling !== dexWrap) body.insertBefore(existing, dexWrap);
      return;
    }
    const obtenues = S.sagaDone ? [1, 2, 3, 4, 5, 6, 7] : S.boules;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "btn-aventure-dojo";
    btn.className = "dj-access";
    btn.innerHTML =
      '<img class="dj-access-seal" src="' + ASSETS + 'sceau-maitre.webp" alt="">' +
      '<span class="dj-access-main">' +
      '<span class="dj-access-title">L\'AVENTURE DU DOJO</span>' +
      '<span class="dj-access-sub">— Les Sept Boules de Cristal —</span>' +
      '<span class="dj-access-boules">' +
      [1, 2, 3, 4, 5, 6, 7].map(function (n) {
        return '<img class="dj-boule' + (obtenues.indexOf(n) >= 0 ? " lit" : "") + '" src="' + ASSETS + "boule-" + n + '.webp" alt="">';
      }).join("") +
      "</span></span>" +
      '<span class="dj-access-enter">Entrer ›</span>';
    btn.addEventListener("click", openModule);
    if (dexWrap && dexWrap.parentNode === body) body.insertBefore(btn, dexWrap);
    else body.appendChild(btn);
  }
  function watchLieu() {
    const body = $id("lieu-body");
    if (body) new MutationObserver(function () { injectButton(); }).observe(body, { childList: true });
    setInterval(injectButton, 1500);
    setInterval(releaseScrollLock, 1000);
  }
  // Filet de sécurité (bug signalé le 2026-12-07 : « en revenant au
  // village, je n'arrive plus à scroller ») — le verrou de défilement du
  // plein écran (body.dj-open) doit sauter dès que le module n'est plus
  // affiché, QUELLE QUE SOIT la sortie empruntée (boutons du module,
  // navigation de l'appli, retour système…). Vérifié chaque seconde.
  function releaseScrollLock() {
    const sec = $id("screen-dojo-aventure");
    if (sec && sec.classList.contains("hidden")) document.body.classList.remove("dj-open");
    else if (!sec) document.body.classList.remove("dj-open");
  }

  /* ── Ouverture / fermeture du module ─────────────────────────── */
  function openModule() {
    buildDOM();
    document.body.classList.add("dj-open"); // fond de page verrouillé : le jeu, fixe plein écran, défile en interne
    const sec0 = $id("screen-dojo-aventure"); if (sec0) sec0.scrollTop = 0; // le jeu s'ouvre toujours tout en haut
    loadState();
    syncTeam(false);
    if (!S.seenIntro) {
      showScreenSafe("dojo-aventure");
      playScene(ASSETS + "scene-ouverture.webp", SCENE_OUVERTURE, function () {
        S.seenIntro = true; persist(); renderTitle();
      });
      return;
    }
    showScreenSafe("dojo-aventure");
    if (S.run) renderGame(); else renderTitle();
  }
  function showScreenSafe(name) {
    if (name !== "dojo-aventure") document.body.classList.remove("dj-open");
    if (typeof showScreen === "function") showScreen(name);
    else {
      $$(".screen").forEach(function (s) { s.classList.add("hidden"); });
      const el = $id("screen-" + name); if (el) el.classList.remove("hidden");
    }
  }
  function quitModule() {
    stopAnim();
    document.body.classList.remove("dj-open");
    if (typeof openLieu === "function") openLieu("dojo");
    else showScreenSafe("lieu");
  }
  function headBoules() {
    const el = $id("dj-head-boules");
    if (el) el.innerHTML = boulesRowHTML(S.sagaDone ? [1, 2, 3, 4, 5, 6, 7] : S.boules, "mini");
  }

  /* ── Écran titre ─────────────────────────────────────────────── */
  function nextDojoNumber() {
    const done = S.test.active ? S.test.boules : S.boules;
    for (let n = 1; n <= 7; n++) if (done.indexOf(n) < 0) return n;
    return 8;
  }
  function renderTitle() {
    buildDOM();
    headBoules();
    $id("dj-head-title").textContent = "Aventure du Dojo";
    $id("dj-view-title").classList.remove("hidden");
    $id("dj-view-game").classList.add("hidden");
    $id("dj-view-combat").classList.add("hidden");
    const act = $id("dj-title-actions");
    let h = "";
    if (S.sagaDone) {
      h = '<div class="dj-done-note">Les sept Boules ont été réunies. Courrousinge vit au village, et le dojo ouvre à l\'aube.<br>Le mur des sceaux et le journal gardent la mémoire des épreuves.</div>';
    } else if (S.run) {
      h = '<button type="button" class="dj-btn dj-btn-main" id="dj-btn-continue">Continuer l\'épreuve ' + S.run.dojo + (S.run.test ? " (test)" : "") + "</button>" +
        '<button type="button" class="dj-btn dj-btn-warn" id="dj-btn-abandon">Abandonner l\'épreuve en cours</button>';
    } else {
      const n = nextDojoNumber();
      if (n <= 7) {
        h = '<button type="button" class="dj-btn dj-btn-main" id="dj-btn-start">Commencer l\'épreuve ' + n + " — Boule à " + n + " étoile" + (n > 1 ? "s" : "") + "</button>" +
          '<div class="dj-start-note">Équipe : ' + (teamResidents().map(function (r) { return r.name; }).join(", ") || "—") +
          " · Points d'exploration : " + (S.test.active ? S.test.stock + " (test)" : S.reserve) + "</div>";
      }
    }
    act.innerHTML = h;
    const start = $id("dj-btn-start");
    if (start) start.addEventListener("click", function () { startRun(false); });
    const cont = $id("dj-btn-continue");
    if (cont) cont.addEventListener("click", renderGame);
    const ab = $id("dj-btn-abandon");
    if (ab) ab.addEventListener("click", function () {
      if (ab.getAttribute("data-confirm")) {
        if (S.run && S.run.test) { /* le stock de test n'est pas remboursé */ }
        S.run = null; persist(); renderTitle();
      } else { ab.setAttribute("data-confirm", "1"); ab.textContent = "Confirmer l'abandon ? (progression de l'épreuve perdue)"; }
    });
    renderTestZone();
  }
  function renderTestZone() {
    const z = $id("dj-test-zone");
    const t = S.test;
    let h = '<div class="dj-test-box"><div class="dj-test-title">Mode test</div>';
    if (t.active) {
      h += '<div class="dj-test-line">Actif — stock de test : <b>' + t.stock + "</b> points · Boules de test : " + (t.boules.length ? t.boules.join(", ") : "aucune") + "</div>" +
        '<button type="button" class="dj-btn" id="dj-test-retry">Relancer l\'épreuve (nouveau donjon)</button>' +
        '<button type="button" class="dj-btn" id="dj-test-off">Quitter le mode test</button>';
    } else {
      h += '<div class="dj-test-line">Pour essayer le module avant le vrai départ : 200 points d\'exploration de test, séparés de la vraie réserve. Rien du test ne touche la vraie campagne.</div>' +
        '<button type="button" class="dj-btn" id="dj-test-on">Activer le mode test (200 points)</button>';
    }
    h += '<button type="button" class="dj-btn dj-btn-danger" id="dj-btn-reset">Réinitialisation totale du module</button></div>';
    z.innerHTML = h;
    const on = $id("dj-test-on");
    if (on) on.addEventListener("click", function () {
      S.test.active = true; S.test.stock = 200; persist(); renderTitle();
      say("Mode test activé : 200 points d'exploration de test.");
    });
    const off = $id("dj-test-off");
    if (off) off.addEventListener("click", function () {
      if (S.run && S.run.test) { say("Termine ou abandonne d'abord l'épreuve de test en cours."); return; }
      S.test.active = false; persist(); renderTitle();
    });
    const retry = $id("dj-test-retry");
    if (retry) retry.addEventListener("click", function () {
      if (!S.run) { say("Aucune épreuve en cours à relancer."); return; }
      if (!S.run.test) { say("La relance libre est réservée au mode test."); return; }
      startRun(true);
    });
    const rst = $id("dj-btn-reset");
    if (rst) rst.addEventListener("click", function () {
      if (rst.getAttribute("data-confirm")) { totalReset(); }
      else { rst.setAttribute("data-confirm", "1"); rst.textContent = "Confirmer ? Tout repart de zéro (épreuves, sceaux, Boules, journal)"; }
    });
  }
  function totalReset() {
    // Les photos de test sont retirées de la Galerie ; les Potins
    // gagnés en test sont débités ; le bloc repart de zéro.
    if (typeof P !== "undefined" && P) {
      if (Array.isArray(P.gallery) && S.test.galleryIds.length) {
        const ids = S.test.galleryIds;
        P.gallery = P.gallery.filter(function (g) { return !g || ids.indexOf(g.id) < 0; });
        if (!Array.isArray(P.galleryDeleted)) P.galleryDeleted = [];
        ids.forEach(function (id) { if (P.galleryDeleted.indexOf(id) < 0) P.galleryDeleted.push(id); });
      }
      if (S.test.potinsGagnes > 0 && typeof P.potins === "number") {
        P.potins = Math.max(0, P.potins - S.test.potinsGagnes);
      }
    }
    S = freshState();
    try { localStorage.removeItem(LS_KEY); } catch (e) {}
    persist();
    say("Module réinitialisé : tout repart de zéro.");
    renderTitle();
  }

  /* ── Démarrage d'une épreuve ─────────────────────────────────── */
  function startRun(isRetry) {
    const testRun = S.test.active;
    const n = S.run && isRetry ? S.run.dojo : nextDojoNumber();
    if (n > 7) { say("Toutes les épreuves sont accomplies."); return; }
    const team = teamResidents();
    const teamSize = Math.max(1, team.length);
    const seed = (Date.now() % 100000000) + Math.floor(Math.random() * 100000);
    let map;
    try { map = DojoGen.generateDojo(n, teamSize, seed); }
    catch (e) { say("Le dojo refuse de s'ouvrir… réessaie dans un instant."); return; }
    const total = map.size * map.size;
    const run = {
      dojo: n, seed: seed, test: testRun, map: map,
      pos: map.entry, lit: new Array(total).fill(false), visited: new Array(total).fill(false),
      pv: 0, pvMaxBonus: 0, forceBonus: 0,
      boostsUsed: [], chestsOpened: [], enemyHp: {}, defeated: [],
      gardienDefait: false, lastBain: null,
      teamIds: team.map(function (r) { return r.id; }), teamPeak: teamSize,
      startedAt: new Date().toISOString()
    };
    run.pv = DojoGen.teamStats(teamSize).pvMax;
    S.run = run;
    lightAround(run.pos);
    run.visited[run.pos] = true;
    journalAdd("debut", "Épreuve " + n + " commencée" + (testRun ? " (mode test)" : "") + " — le dojo s'éclaire autour de l'entrée.");
    persist();
    renderGame();
    // Briefing du maître dans sa salle centrale (pour la 1, il
    // suit la scène d'ouverture jouée à la première entrée).
    playScene(ASSETS + "scene-maitre.webp", courrousingeScene(BRIEFINGS[n]), null);
  }
  function lightAround(i) {
    const run = S.run, map = run.map, edges = edgeSet();
    run.lit[i] = true;
    for (const j of DojoGen.neighbors(map.size, i)) {
      if (edges.has(DojoGen.edgeKey(i, j))) run.lit[j] = true;
    }
  }
  let _edgeCache = null;
  function edgeSet() {
    if (!S.run) return new Set();
    if (!_edgeCache || _edgeCache.run !== S.run) {
      _edgeCache = { run: S.run, set: new Set(S.run.map.edges) };
    }
    return _edgeCache.set;
  }

  /* ── Rendu de l'écran de jeu ─────────────────────────────────── */
  let view = { mode: "full", cx: 0, cy: 0, scale: 2.1 }; // caméra (mode zoom)
  let anim = { raf: 0, t: 0, from: null, to: null, start: 0 };
  const tileImgs = {}, spriteImgs = {};
  let hgssIndex = null;

  function loadTile(name) {
    if (!tileImgs[name]) {
      const im = new Image();
      im.src = ASSETS + "tiles/" + name + ".webp";
      im.onload = function () { drawMap(); };
      tileImgs[name] = im;
    }
    return tileImgs[name];
  }
  /* Sprite de la Boule de cristal du dojo n (marqueur d'objectif
     sur la carte — demande du joueur, 2026-12-07 : la Boule
     elle-même plutôt que des étoiles). */
  const bouleImgs = {};
  function loadBoule(n) {
    if (!bouleImgs[n]) {
      const im = new Image();
      im.src = ASSETS + "boule-" + n + ".webp";
      im.onload = function () { drawMap(); };
      bouleImgs[n] = im;
    }
    return bouleImgs[n];
  }
  function loadSprite(dex) {
    if (!spriteImgs[dex]) {
      const im = new Image();
      im.src = "assets/hgss/" + dex + ".png";
      im.onload = function () { drawMap(); };
      spriteImgs[dex] = im;
    }
    return spriteImgs[dex];
  }
  function tileFor(room) {
    switch (room.type) {
      case "entree": return "entree";
      case "entrainement": return "entrainement";
      case "musculation": return "musculation";
      case "soin": return "bain";
      case "boss": return "boss";
      case "objectif": return "objectif";
      case "combat": return room.enemy && (room.enemy.rank === "confirme" || room.enemy.rank === "sentinelle") ? "arene" : "tapis";
      default: return AMBIANCE_TILES[Math.abs(room.i * 7) % AMBIANCE_TILES.length];
    }
  }

  function renderGame() {
    buildDOM();
    headBoules();
    $id("dj-head-title").textContent = S.run ? ("Épreuve " + S.run.dojo + " — " + DOJO_THEMES[S.run.dojo - 1].name + (S.run.test ? " (test)" : "")) : "Aventure du Dojo";
    $id("dj-view-title").classList.add("hidden");
    $id("dj-view-combat").classList.add("hidden");
    $id("dj-view-game").classList.remove("hidden");
    // Cadre d'ambiance du dojo en cours : la carte se loge dans son trou.
    (function () {
      const frame = $id("dj-mapframe"), inner = $id("dj-mapinner");
      if (!frame || !inner || !S.run) return;
      const h = FRAME_HOLES[S.run.dojo] || FRAME_HOLES[1];
      const pre = new Image(); pre.src = "assets/dojo/frames/cadre-" + S.run.dojo + ".webp";
      frame.style.backgroundImage = "url(assets/dojo/frames/cadre-" + S.run.dojo + ".webp)";
      inner.style.left = (h[0] * 100) + "%";
      inner.style.top = (h[1] * 100) + "%";
      inner.style.width = (h[2] * 100) + "%";
      inner.style.height = (h[3] * 100) + "%";
    })();
    if (!hgssIndex) {
      fetch("assets/hgss/index.json").then(function (r) { return r.json(); })
        .then(function (j) { hgssIndex = j; drawMap(); }).catch(function () { hgssIndex = { sheets: {} }; });
    }
    ["entree", "entrainement", "musculation", "bain", "boss", "objectif", "tapis", "arene", "coffre-ferme", "coffre-ouvert", "ambiance"].forEach(loadTile);
    renderHUD();
    renderRoomCard();
    startAnim();
  }
  function renderHUD() {
    const el = $id("dj-hud"); if (!el || !S.run) return;
    const pvMax = runPvMax(), pv = Math.max(0, S.run.pv);
    const pct = Math.max(0, Math.min(100, Math.round(pv / pvMax * 100)));
    el.innerHTML =
      '<div class="dj-hud-line"><span>Points d\'exploration : <b>' + activeStock() + "</b>" + (S.run.test ? ' <span class="dj-test-badge">TEST</span>' : "") + '</span><span>Force <b>' + runForce() + "</b></span></div>" +
      '<div class="dj-hud-line"><span>PV ' + pv + "/" + pvMax + '</span><span class="dj-pvbar"><span class="dj-pvfill" style="width:' + pct + '%"></span></span></div>';
  }

  function roomCardInfo() {
    const run = S.run, room = run.map.rooms[run.pos];
    let title = ROOM_NAMES[room.type] || "Salle";
    let lines = [];
    if (room.type === "entree") lines.push("Le point de départ de l'épreuve. En cas de défaite, l'équipe y revient si aucun bain n'a été visité.");
    if (room.type === "entrainement") lines.push(run.boostsUsed.indexOf(room.i) >= 0 ? "Les sacs de frappe portent les traces de votre passage. (Force +5 déjà pris)" : "Sacs de frappe, makiwara, armes en bois : l'équipe s'y est entraînée. Force +5 !");
    if (room.type === "musculation") lines.push(run.boostsUsed.indexOf(room.i) >= 0 ? "Les machines sont encore chaudes. (PV max +25 déjà pris)" : "Machines et haltères : l'équipe s'est renforcée. PV max +25 !");
    if (room.type === "soin") lines.push("Un bain chaud et silencieux. S'y baigner rend tous les PV (1 point d'exploration). C'est aussi le point de retour en cas de défaite.");
    if (room.type === "ambiance") {
      if (room.chest && run.chestsOpened.indexOf(room.i) < 0) lines.push("Un coffre ancien attend dans un coin de la pièce…");
      else if (room.chest) lines.push("Le coffre ouvert ne contient plus que de la poussière.");
      else lines.push("Une salle calme du vieux dojo. Les sorties de ta pièce brillent en doré.");
    }
    if (room.type === "combat" || room.type === "boss") {
      if (run.defeated.indexOf(room.i) >= 0) lines.push("L'Esprit qui rôdait ici a rejoint le silence du dojo.");
      else if (room.enemy) {
        const hp = run.enemyHp[room.i] !== undefined ? run.enemyHp[room.i] : room.enemy.pv;
        lines.push(RANK_LABEL[room.enemy.rank] + " — " + room.enemy.name + " (Force " + room.enemy.force + ", " + hp + "/" + room.enemy.pv + " PV) rôde dans cette salle.");
      }
    }
    if (room.type === "objectif") {
      lines.push(run.gardienDefait ? "La Boule de cristal luit sur son socle. Elle vous attend." : "La Boule de cristal est là… mais un sceau ancien la protège : le Gardien veille encore.");
    }
    let action = "";
    if (room.type === "soin" && run.pv < runPvMax()) {
      action = '<button type="button" class="dj-btn dj-btn-main" id="dj-btn-bain">Prendre un bain chaud — 1 point</button>';
    }
    return { title: title, lines: lines, action: action };
  }
  function renderRoomCard() {
    const el = $id("dj-roomcard"); if (!el || !S.run) return;
    const info = roomCardInfo();
    el.innerHTML = '<div class="dj-room-title">Pièce actuelle — ' + info.title + "</div>" +
      info.lines.map(function (l) { return '<div class="dj-room-line">' + l + "</div>"; }).join("") + info.action;
    const b = $id("dj-btn-bain");
    if (b) b.addEventListener("click", useBain);
  }
  function useBain() {
    const run = S.run;
    if (activeStock() < 1) { say("Plus de points d'exploration pour le bain."); return; }
    spendPoints(1);
    run.pv = runPvMax();
    run.lastBain = run.pos;
    journalAdd("bain", "Bain chaud : l'équipe récupère tous ses PV.");
    persist(); renderHUD(); renderRoomCard(); drawMap();
    say("L'équipe se repose dans le bain chaud. PV au maximum !");
  }

  /* ── Dessin de la carte (canvas) ─────────────────────────────── */
  function startAnim() {
    stopAnim();
    const loop = function (t) {
      anim.t = t || 0;
      drawMap();
      anim.raf = requestAnimationFrame(loop);
    };
    anim.raf = requestAnimationFrame(loop);
  }
  function stopAnim() { if (anim.raf) cancelAnimationFrame(anim.raf); anim.raf = 0; }

  function drawMap() {
    const cv = $id("dj-canvas"); if (!cv || !S.run || $id("dj-view-game").classList.contains("hidden")) return;
    const run = S.run, map = run.map, size = map.size;
    const ctx = cv.getContext("2d");
    const W = cv.width, H = cv.height;
    ctx.imageSmoothingEnabled = false;
    // Caméra
    let cell, ox, oy;
    if (view.mode === "full") {
      cell = Math.floor(Math.min(W, H) / size);
      ox = Math.floor((W - cell * size) / 2); oy = Math.floor((H - cell * size) / 2);
    } else {
      cell = Math.floor(Math.min(W, H) / size * view.scale);
      ox = W / 2 - (view.cx + 0.5) * cell; oy = H / 2 - (view.cy + 0.5) * cell;
    }
    drawMapInto(ctx, { size: size, cell: cell, ox: ox, oy: oy, W: W, H: H, t: anim.t });
    drawMinimap();
  }
  // Dessin paramétrable (réutilisé pour la photo souvenir de Galerie).
  function drawMapInto(ctx, o) {
    const run = S.run, map = run.map, size = o.size, cell = o.cell;
    const edges = edgeSet();
    ctx.fillStyle = "#0D1526";
    ctx.fillRect(0, 0, o.W, o.H);
    const X = function (c) { return o.ox + c * cell; };
    const Y = function (r) { return o.oy + r * cell; };
    // Fonds des pièces
    for (const room of map.rooms) {
      const p = DojoGen.rc(size, room.i), x = X(p.c), y = Y(p.r);
      if (run.lit[room.i]) {
        const im = loadTile(tileFor(room));
        if (im.complete && im.naturalWidth) ctx.drawImage(im, x, y, cell, cell);
        else { ctx.fillStyle = "#2A3350"; ctx.fillRect(x, y, cell, cell); }
        if (!run.visited[room.i]) { ctx.fillStyle = "rgba(10,14,28,0.25)"; ctx.fillRect(x, y, cell, cell); }
      } else {
        ctx.fillStyle = "#0F1626";
        ctx.fillRect(x, y, cell, cell);
        ctx.fillStyle = "rgba(120,140,190,0.35)";
        ctx.font = "bold " + Math.max(9, cell * 0.16) + "px sans-serif";
        ctx.textAlign = "left"; ctx.textBaseline = "top";
        ctx.fillText(String(room.i + 1), x + cell * 0.07, y + cell * 0.05);
      }
    }
    // Marqueur de la salle objectif : LE SPRITE DE LA BOULE du
    // dojo en cours (demandes du joueur, 2026-12-07 — « Mets y
    // directement le sprite de la boule de cristal du donjon
    // concerné », à la place des étoiles dorées ; puis « Ce
    // sprite aussi doit être remplacé par la dragon ball » pour
    // le socle de pierre de la tuile objectif, qui restait vide).
    // La Boule est donc dessinée PARTOUT où l'objectif apparaît :
    // pièce sombre → la Boule luit dans le noir avec un halo doré
    // pulsant (le but est connu dès le départ) ; pièce allumée →
    // la Boule repose sur le socle de la tuile, y compris après
    // la chute du Gardien (elle attend qu'on vienne la prendre).
    // Tant que l'image charge, repli sur l'ancienne étincelle
    // dans le noir seulement (le socle seul suffit en pleine
    // lumière).
    {
      const p = DojoGen.rc(size, map.objectif);
      const litObj = !!run.lit[map.objectif];
      const cxp = X(p.c) + cell / 2, cyp = Y(p.r) + cell * (litObj ? 0.42 : 0.5);
      const tw = 0.6 + 0.4 * Math.sin((o.t || 0) / 350);
      const bim = loadBoule(map.n);
      if (bim.complete && bim.naturalWidth) {
        if (!litObj) {
          const halo = ctx.createRadialGradient(cxp, cyp, cell * 0.05, cxp, cyp, cell * 0.52);
          halo.addColorStop(0, "rgba(255,190,60," + (0.34 + 0.18 * tw) + ")");
          halo.addColorStop(1, "rgba(255,190,60,0)");
          ctx.fillStyle = halo;
          ctx.fillRect(cxp - cell * 0.55, cyp - cell * 0.55, cell * 1.1, cell * 1.1);
        }
        const bs = cell * (litObj ? 0.5 : 0.62) * (1 + 0.04 * tw);
        ctx.drawImage(bim, cxp - bs / 2, cyp - bs / 2, bs, bs);
      } else if (!litObj) {
        ctx.fillStyle = "rgba(255,205,60," + (0.55 + 0.35 * tw) + ")";
        ctx.font = Math.floor(cell * 0.34) + "px sans-serif";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText("✦", cxp, Y(p.r) + cell * 0.22);
      }
    }
    // Teinte d'ambiance du thème du dojo (habillage visuel seul)
    const theme = DOJO_THEMES[map.n - 1];
    if (theme && theme.tint) {
      ctx.fillStyle = theme.tint;
      ctx.fillRect(o.ox, o.oy, cell * size, cell * size);
    }
    // Filet de grille entre pièces éteintes
    ctx.strokeStyle = "rgba(43,55,88,0.8)";
    ctx.lineWidth = Math.max(1, cell * 0.02);
    ctx.beginPath();
    for (let r = 0; r <= size; r++) { ctx.moveTo(X(0), Y(r)); ctx.lineTo(X(size), Y(r)); }
    for (let c = 0; c <= size; c++) { ctx.moveTo(X(c), Y(0)); ctx.lineTo(X(c), Y(size)); }
    ctx.stroke();
    // Murs et ouvertures là où la lumière les révèle
    const wt = Math.max(3, cell * 0.13); // demi-épaisseur ≈ maquette validée
    function beam(x1, y1, x2, y2) {
      ctx.strokeStyle = "#4A3220"; ctx.lineWidth = wt * 2; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.strokeStyle = "rgba(150,105,55,0.55)"; ctx.lineWidth = Math.max(1, wt * 0.5);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }
    function edgeDraw(a, b) {
      const pa = DojoGen.rc(size, a), pb = DojoGen.rc(size, b);
      const open = edges.has(DojoGen.edgeKey(a, b));
      if (pb.c === pa.c + 1) { // b à droite de a : bord vertical
        const x = X(pb.c), y1 = Y(pa.r), y2 = y1 + cell;
        if (open) { beam(x, y1, x, y1 + cell * 0.35); beam(x, y1 + cell * 0.65, x, y2); }
        else beam(x, y1, x, y2);
      } else { // b en dessous de a : bord horizontal
        const y = Y(pb.r), x1 = X(pa.c), x2 = x1 + cell;
        if (open) { beam(x1, y, x1 + cell * 0.35, y); beam(x1 + cell * 0.65, y, x2, y); }
        else beam(x1, y, x2, y);
      }
    }
    for (let i = 0; i < size * size; i++) {
      const p = DojoGen.rc(size, i);
      if (p.c < size - 1 && (run.lit[i] || run.lit[i + 1])) edgeDraw(i, i + 1);
      if (p.r < size - 1 && (run.lit[i] || run.lit[i + size])) edgeDraw(i, i + size);
    }
    // Cadre extérieur (côtés touchant une pièce allumée)
    ctx.strokeStyle = "#4A3220"; ctx.lineWidth = wt * 2;
    ctx.strokeRect(X(0), Y(0), cell * size, cell * size);
    // Seuils dorés de la pièce courante
    const cur = DojoGen.rc(size, run.pos);
    ctx.fillStyle = "#FFC93C";
    ctx.shadowColor = "rgba(255,190,40,0.9)"; ctx.shadowBlur = cell * 0.16;
    for (const j of DojoGen.neighbors(size, run.pos)) {
      if (!edges.has(DojoGen.edgeKey(run.pos, j))) continue;
      const pj = DojoGen.rc(size, j);
      const w = cell * 0.3, h = Math.max(4, cell * 0.09);
      if (pj.c === cur.c + 1) roundRect(ctx, X(pj.c) - h / 2, Y(cur.r) + (cell - w) / 2, h, w, h / 2);
      else if (pj.c === cur.c - 1) roundRect(ctx, X(cur.c) - h / 2, Y(cur.r) + (cell - w) / 2, h, w, h / 2);
      else if (pj.r === cur.r + 1) roundRect(ctx, X(cur.c) + (cell - w) / 2, Y(pj.r) - h / 2, w, h, h / 2);
      else if (pj.r === cur.r - 1) roundRect(ctx, X(cur.c) + (cell - w) / 2, Y(cur.r) - h / 2, w, h, h / 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
    // Coffres
    for (const room of map.rooms) {
      if (!room.chest || !run.lit[room.i]) continue;
      const p = DojoGen.rc(size, room.i);
      const opened = run.chestsOpened.indexOf(room.i) >= 0;
      const im = loadTile(opened ? "coffre-ouvert" : "coffre-ferme");
      if (im.complete && im.naturalWidth) {
        const s = cell * 0.62;
        ctx.globalAlpha = opened ? 0.55 : 1;
        ctx.drawImage(im, X(p.c) + (cell - s) / 2, Y(p.r) + (cell - s) / 2, s, s * (im.naturalHeight / im.naturalWidth));
        ctx.globalAlpha = 1;
      }
    }
    // Ennemis (frame « debout » de leur planche HGSS)
    for (const room of map.rooms) {
      if (!room.enemy || !run.lit[room.i] || run.defeated.indexOf(room.i) >= 0) continue;
      if (hgssIndex && hgssIndex.sheets && !hgssIndex.sheets[String(room.enemy.dex)]) continue;
      const im = loadSprite(room.enemy.dex);
      if (!im.complete || !im.naturalWidth) continue;
      const p = DojoGen.rc(size, room.i);
      drawFrame(ctx, im, 0, 2, X(p.c) + cell / 2, Y(p.r) + cell * 0.92, cell * 0.8);
    }
    // Équipe dans la pièce courante (sprites HGSS, léger balancement)
    const team = teamResidents();
    const bob = Math.sin((o.t || 0) / 300) * cell * 0.02;
    const shown = team.slice(0, 3);
    shown.forEach(function (r, k) {
      if (hgssIndex && hgssIndex.sheets && !hgssIndex.sheets[String(r.dex)]) return;
      const im = loadSprite(r.dex);
      if (!im.complete || !im.naturalWidth) return;
      const spread = shown.length === 1 ? [0.5] : shown.length === 2 ? [0.34, 0.66] : [0.26, 0.5, 0.74];
      drawFrame(ctx, im, 0, 2, X(cur.c) + cell * spread[k], Y(cur.r) + cell * 0.94 + (k % 2 ? bob : -bob), cell * 0.72);
    });
    // Anneau doré sous la pièce courante
    ctx.strokeStyle = "rgba(255,201,60,0.75)"; ctx.lineWidth = Math.max(2, cell * 0.035);
    ctx.strokeRect(X(cur.c) + 2, Y(cur.r) + 2, cell - 4, cell - 4);
  }
  function drawFrame(ctx, im, col, row, cx, bottom, h) {
    const sw = 32, sh = 32;
    const w = h * (sw / sh);
    ctx.drawImage(im, col * sw, row * sh, sw, sh, cx - w / 2, bottom - h, w, h);
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function drawMinimap() {
    const mm = $id("dj-minimap"); if (!mm || !S.run) return;
    if (view.mode !== "zoom") { mm.classList.add("hidden"); return; }
    mm.classList.remove("hidden");
    const run = S.run, size = run.map.size;
    const ctx = mm.getContext("2d");
    const cell = mm.width / size;
    ctx.fillStyle = "#0D1526"; ctx.fillRect(0, 0, mm.width, mm.height);
    for (const room of run.map.rooms) {
      const p = DojoGen.rc(size, room.i);
      ctx.fillStyle = run.lit[room.i] ? "#7A6238" : "#1A2440";
      ctx.fillRect(p.c * cell + 1, p.r * cell + 1, cell - 2, cell - 2);
    }
    const p = DojoGen.rc(size, run.pos);
    ctx.fillStyle = "#FFC93C";
    ctx.fillRect(p.c * cell + 1, p.r * cell + 1, cell - 2, cell - 2);
    // Cadre de la zone regardée
    const cv = $id("dj-canvas");
    const zcell = Math.floor(Math.min(cv.width, cv.height) / size * view.scale);
    const vw = cv.width / zcell, vh = cv.height / zcell;
    ctx.strokeStyle = "#FAF5E9"; ctx.lineWidth = 2;
    ctx.strokeRect((view.cx + 0.5 - vw / 2) * cell, (view.cy + 0.5 - vh / 2) * cell, vw * cell, vh * cell);
  }

  /* ── Entrées : toucher, glisser (zoom), croix ────────────────── */
  function bindCanvas() {
    const cv = $id("dj-canvas"); if (!cv) return;
    let drag = null;
    function toRoom(ev) {
      const rect = cv.getBoundingClientRect();
      const px = (ev.clientX - rect.left) * (cv.width / rect.width);
      const py = (ev.clientY - rect.top) * (cv.height / rect.height);
      const size = S.run.map.size;
      let cell, ox, oy;
      if (view.mode === "full") {
        cell = Math.floor(Math.min(cv.width, cv.height) / size);
        ox = Math.floor((cv.width - cell * size) / 2); oy = Math.floor((cv.height - cell * size) / 2);
      } else {
        cell = Math.floor(Math.min(cv.width, cv.height) / size * view.scale);
        ox = cv.width / 2 - (view.cx + 0.5) * cell; oy = cv.height / 2 - (view.cy + 0.5) * cell;
      }
      const c = Math.floor((px - ox) / cell), r = Math.floor((py - oy) / cell);
      if (c < 0 || r < 0 || c >= size || r >= size) return -1;
      return r * size + c;
    }
    cv.addEventListener("pointerdown", function (ev) {
      drag = { x: ev.clientX, y: ev.clientY, cx: view.cx, cy: view.cy, moved: false };
    });
    cv.addEventListener("pointermove", function (ev) {
      if (!drag || view.mode !== "zoom" || !S.run) return;
      const rect = cv.getBoundingClientRect();
      const size = S.run.map.size;
      const cellPx = (Math.min(cv.width, cv.height) / size * view.scale) * (rect.width / cv.width);
      const dx = (ev.clientX - drag.x) / cellPx, dy = (ev.clientY - drag.y) / cellPx;
      if (Math.abs(ev.clientX - drag.x) + Math.abs(ev.clientY - drag.y) > 9) drag.moved = true;
      if (drag.moved) {
        view.cx = Math.max(0, Math.min(size - 1, drag.cx - dx));
        view.cy = Math.max(0, Math.min(size - 1, drag.cy - dy));
        drawMap();
      }
    });
    cv.addEventListener("pointerup", function (ev) {
      if (!drag) return;
      const wasDrag = drag.moved; drag = null;
      if (wasDrag || !S.run) return;
      const room = toRoom(ev);
      if (room >= 0) tapRoom(room);
    });
    document.addEventListener("keydown", function (ev) {
      if (!S.run || $id("screen-dojo-aventure").classList.contains("hidden")) return;
      if (!$id("dj-view-game") || $id("dj-view-game").classList.contains("hidden")) return;
      const size = S.run.map.size;
      if (ev.key === "ArrowUp") tryMove(S.run.pos - size);
      else if (ev.key === "ArrowDown") tryMove(S.run.pos + size);
      else if (ev.key === "ArrowLeft") tryMove(S.run.pos - 1);
      else if (ev.key === "ArrowRight") tryMove(S.run.pos + 1);
      else return;
      ev.preventDefault();
    });
  }
  function toggleView() {
    if (view.mode === "full") {
      view.mode = "zoom";
      const p = DojoGen.rc(S.run.map.size, S.run.pos);
      view.cx = p.c; view.cy = p.r;
      $id("dj-btn-view").textContent = "Tout voir";
      $id("dj-btn-recenter").classList.remove("hidden");
    } else {
      view.mode = "full";
      $id("dj-btn-view").textContent = "Zoom";
      $id("dj-btn-recenter").classList.add("hidden");
    }
    drawMap();
  }
  function recenter() {
    if (!S.run) return;
    const p = DojoGen.rc(S.run.map.size, S.run.pos);
    view.cx = p.c; view.cy = p.r;
    drawMap();
  }

  /* ── Déplacements et effets de pièces ────────────────────────── */
  let walking = false;
  function tapRoom(target) {
    const run = S.run; if (!run || walking) return;
    if (target === run.pos) return;
    const edges = edgeSet(), size = run.map.size;
    if (!run.lit[target]) { say("Cette pièce est encore dans le noir."); return; }
    // Chemin par les pièces ALLUMÉES (connexions connues)
    const path = DojoGen.bfsPath(size, edges, run.pos, target);
    if (!path || path.length < 2) { say("Aucun passage connu ne mène là-bas."); return; }
    // Coût = premières visites le long du chemin
    let cost = 0;
    for (let k = 1; k < path.length; k++) if (!run.visited[path[k]]) cost++;
    if (cost > activeStock()) {
      say("Il te faut " + cost + " point" + (cost > 1 ? "s" : "") + " d'exploration pour ce trajet — il t'en reste " + activeStock() + ".");
      return;
    }
    walkPath(path.slice(1));
  }
  function tryMove(target) {
    const run = S.run; if (!run || walking) return;
    const size = run.map.size;
    if (target < 0 || target >= size * size) return;
    const a = DojoGen.rc(size, run.pos), b = DojoGen.rc(size, target);
    if (Math.abs(a.r - b.r) + Math.abs(a.c - b.c) !== 1) return;
    if (!edgeSet().has(DojoGen.edgeKey(run.pos, target))) { say("Un mur bloque ce côté."); return; }
    tapRoom(target);
  }
  function walkPath(steps) {
    walking = true;
    const step = function () {
      if (!steps.length || !S.run) { walking = false; return; }
      const next = steps.shift();
      const ok = enterRoom(next);
      renderHUD(); renderRoomCard(); drawMap();
      if (!ok) { walking = false; return; } // combat ou fin : on s'arrête
      if (steps.length) setTimeout(step, 150);
      else walking = false;
    };
    step();
  }
  // Entre dans une pièce. Renvoie false si la marche doit s'arrêter
  // (combat déclenché, défaite, fin d'épreuve).
  function enterRoom(i) {
    const run = S.run, room = run.map.rooms[i];
    const first = !run.visited[i];
    if (first) {
      if (activeStock() < 1) { say("Plus de points d'exploration !"); return false; }
      spendPoints(1);
      run.visited[i] = true;
    }
    run.pos = i;
    lightAround(i);
    syncTeam(true);
    if (first) {
      if (room.type === "entrainement" && run.boostsUsed.indexOf(i) < 0) {
        run.boostsUsed.push(i); run.forceBonus += 5;
        say("Entraînement terminé : Force +5 !");
      }
      if (room.type === "musculation" && run.boostsUsed.indexOf(i) < 0) {
        run.boostsUsed.push(i); run.pvMaxBonus += 25; run.pv += 25;
        say("Séance de musculation : PV max +25 !");
      }
      if (room.chest && run.chestsOpened.indexOf(i) < 0) openChest(i);
    }
    if ((room.type === "combat" || room.type === "boss") && room.enemy && run.defeated.indexOf(i) < 0) {
      persist();
      startCombat(i);
      return false;
    }
    if (room.type === "objectif") {
      if (run.gardienDefait) { persist(); finishRun(); return false; }
      say("Un sceau ancien protège la Boule : le Gardien veille encore.");
    }
    persist();
    return true;
  }
  function openChest(i) {
    const run = S.run, room = run.map.rooms[i];
    run.chestsOpened.push(i);
    S.stats.coffres++;
    if (room.chest === "souffle") {
      run.pv = Math.min(runPvMax(), run.pv + 15);
      journalAdd("coffre", "Coffre : Souffle de vie (+15 PV).");
      say("Coffre ! Souffle de vie : +15 PV.");
    } else if (room.chest === "reserve") {
      gainPoints(1);
      journalAdd("coffre", "Coffre : Réserve du maître (+1 point d'exploration).");
      say("Coffre ! Réserve du maître : +1 point d'exploration.");
    } else if (room.chest === "potins") {
      if (typeof P !== "undefined" && P && typeof P.potins === "number") {
        P.potins += 10;
        if (run.test) S.test.potinsGagnes += 10;
      }
      journalAdd("coffre", "Coffre : Potins oubliés (+10 Potins).");
      say("Coffre ! Potins oubliés : +10 Potins.");
    } else if (room.chest === "fragment") {
      const fr = FRAGMENTS[run.dojo];
      if (fr && S.fragments.indexOf(run.dojo) < 0) S.fragments.push(run.dojo);
      journalAdd("fragment", fr ? (fr.titre + " — « " + fr.texte.split("\n")[0] + " » (texte complet dans le journal)") : "Fragment d'histoire.");
      say("Coffre ! Un fragment du journal de Courrousinge… (à lire dans le journal d'expédition)");
    }
  }

  /* ── Combat : résolution automatique en rounds enchaînés ─────── */
  function startCombat(roomIdx) {
    const run = S.run, room = run.map.rooms[roomIdx], enemy = room.enemy;
    const force = runForce();
    let eHp = run.enemyHp[roomIdx] !== undefined ? run.enemyHp[roomIdx] : enemy.pv;
    let tPv = run.pv;
    const rounds = [];
    while (eHp > 0 && tPv > 0) {
      const assaut = force * 3;
      eHp -= assaut;
      const rip = Math.max(3, Math.round(enemy.force - force / 2));
      tPv -= rip;
      rounds.push({ assaut: assaut, eHp: Math.max(0, eHp), rip: rip, tPv: Math.max(0, tPv) });
    }
    const victory = eHp <= 0;
    run.enemyHp[roomIdx] = Math.max(0, eHp);
    run.pv = Math.max(0, tPv);
    // Récompenses de victoire (décision du joueur, 2026-12-07) :
    // Potins selon le rang — élève 5, confirmé 10, Sentinelle 15,
    // Gardien 25 (+ la Boule pour le Gardien) ; trace au journal ;
    // aucun remboursement de points d'exploration ni de PV.
    const REWARDS = { eleve: 5, confirme: 10, sentinelle: 15, gardien: 25 };
    let reward = 0;
    if (victory) {
      run.defeated.push(roomIdx);
      S.stats.combats++;
      if (room.type === "boss") run.gardienDefait = true;
      reward = REWARDS[enemy.rank] || 0;
      if (reward > 0 && typeof P !== "undefined" && P && typeof P.potins === "number") {
        P.potins += reward;
        if (run.test) S.test.potinsGagnes += reward;
      }
      journalAdd("combat", "Victoire contre " + enemy.name + " (" + RANK_LABEL[enemy.rank] + ") en " + rounds.length + " round" + (rounds.length > 1 ? "s" : "") + " — +" + reward + " Potins.");
    } else {
      journalAdd("combat", "Défaite contre " + enemy.name + " — retraite " + (run.lastBain !== null ? "au bain chaud" : "à l'entrée") + ". L'Esprit garde ses blessures (" + Math.max(0, eHp) + "/" + enemy.pv + " PV).");
    }
    persist();
    renderCombat(room, rounds, victory, reward);
  }
  function renderCombat(room, rounds, victory, reward) {
    stopAnim();
    $id("dj-view-game").classList.add("hidden");
    $id("dj-view-title").classList.add("hidden");
    const view = $id("dj-view-combat");
    view.classList.remove("hidden");
    $id("dj-head-title").textContent = room.type === "boss" ? "Salle du Gardien" : "Salle de combat";
    const enemy = room.enemy;
    const tile = room.type === "boss" ? "boss" : (enemy.rank === "eleve" ? "tapis" : "arene");
    const team = teamResidents();
    const lead = team[0];
    const pvMax = runPvMax();
    let lines = "";
    rounds.forEach(function (r, k) {
      lines += '<div class="dj-combat-line">Round ' + (k + 1) + " — Assaut de l'équipe : " + r.assaut + " dégâts.</div>";
      if (r.eHp > 0) lines += '<div class="dj-combat-line">' + enemy.name + " tient bon : " + r.eHp + "/" + enemy.pv + " PV.</div>";
      else lines += '<div class="dj-combat-line">' + enemy.name + " s'effondre !</div>";
      lines += '<div class="dj-combat-line">Sa riposte : −' + r.rip + " PV. Équipe : " + r.tPv + "/" + pvMax + ".</div>";
    });
    if (victory) {
      lines += '<div class="dj-combat-verdict">VICTOIRE' + (reward ? " — +" + reward + " Potins" : "") + '</div><div class="dj-combat-line">L\'Esprit rejoint le silence du dojo.</div>';
      if (room.type === "boss") lines += '<div class="dj-combat-line">Le Gardien s\'incline. Le sceau de la Boule de cristal s\'est levé…</div>';
    } else {
      lines += '<div class="dj-combat-verdict defaite">DÉFAITE</div><div class="dj-combat-line">L\'équipe bat en retraite ' + (S.run.lastBain !== null ? "jusqu'au bain chaud" : "jusqu'à l'entrée") + ' et se relève, déterminée (PV restaurés à 25 %). L\'Esprit garde ses blessures : la prochaine tentative partira de là.</div>';
    }
    lines += '<div class="dj-combat-note">Le combat se résout tout seul : ta stratégie, c\'est de choisir quand entrer dans la salle.</div>';
    view.innerHTML =
      '<div class="dj-rank-pill">' + RANK_LABEL[enemy.rank] + "</div>" +
      '<div class="dj-combat-stage" style="background-image:url(\'' + ASSETS + "tiles/" + tile + ".webp')\">" +
      '<div class="dj-enemy-card"><div>' + enemy.name + (victory ? " — K.O." : "") + "</div><div>PV " + Math.max(0, S.run.enemyHp[room.i]) + "/" + enemy.pv + '</div><div class="dj-pvbar"><span class="dj-pvfill enemy" style="width:' + Math.round(Math.max(0, S.run.enemyHp[room.i]) / enemy.pv * 100) + '%"></span></div></div>' +
      '<img class="dj-enemy-sprite" id="dj-enemy-sprite" alt="' + enemy.name + '">' +
      "</div>" +
      '<div class="dj-team-bar">' + (lead ? '<img class="dj-team-sprite" id="dj-team-sprite" alt="">' : "") +
      "<span>" + (lead ? lead.name : "Équipe") + " — ton équipe<br>PV " + Math.max(0, S.run.pv) + "/" + pvMax + "</span>" +
      '<span class="dj-pvbar"><span class="dj-pvfill" style="width:' + Math.round(Math.max(0, S.run.pv) / pvMax * 100) + '%"></span></span>' +
      "<span>Force " + runForce() + "</span></div>" +
      '<div class="dj-combat-log"><div class="dj-combat-title">Résolution du combat</div>' + lines + "</div>" +
      '<button type="button" class="dj-btn dj-btn-main" id="dj-combat-continue">Continuer</button>';
    // Sprites HGSS détourés par frame (canvas → dataURL)
    setFrameSprite($id("dj-enemy-sprite"), enemy.dex, 2.2);
    if (lead) setFrameSprite($id("dj-team-sprite"), lead.dex, 1);
    $id("dj-combat-continue").addEventListener("click", function () {
      if (!victory) applyRetreat();
      view.classList.add("hidden");
      renderGame();
    });
  }
  // Extrait une frame 32×32 d'une planche HGSS et la pose dans un <img>.
  const frameCache = {};
  function setFrameSprite(imgEl, dex, scale) {
    if (!imgEl) return;
    if (hgssIndex && hgssIndex.sheets && !hgssIndex.sheets[String(dex)]) { imgEl.style.display = "none"; return; }
    const key = dex + "@" + scale;
    if (frameCache[key]) { imgEl.src = frameCache[key]; return; }
    const im = new Image();
    im.onload = function () {
      try {
        const c = document.createElement("canvas");
        c.width = 32 * scale; c.height = 32 * scale;
        const ctx = c.getContext("2d");
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(im, 0, 64, 32, 32, 0, 0, c.width, c.height);
        frameCache[key] = c.toDataURL();
        imgEl.src = frameCache[key];
      } catch (e) {}
    };
    im.src = "assets/hgss/" + dex + ".png";
  }
  // DÉFAITE : retraite au dernier bain visité (ou à l'entrée) ;
  // l'équipe se relève à 25 % de ses PV max (règle VALIDÉE par le
  // joueur le 2026-12-07) ; l'ennemi garde les dégâts subis
  // (enemyHp déjà persisté).
  function applyRetreat() {
    const run = S.run; if (!run) return;
    run.pos = run.lastBain !== null ? run.lastBain : run.map.entry;
    run.pv = Math.max(1, Math.ceil(runPvMax() * 0.25));
    lightAround(run.pos);
    persist();
  }

  /* ── Fin d'épreuve et de saga ────────────────────────────────── */
  function finishRun() {
    const run = S.run, n = run.dojo;
    S.stats.epreuves++;
    const isTest = run.test;
    if (isTest) { if (S.test.boules.indexOf(n) < 0) S.test.boules.push(n); }
    else if (S.boules.indexOf(n) < 0) S.boules.push(n);
    journalAdd("boule", "Boule à " + n + " étoile" + (n > 1 ? "s" : "") + " rapportée à Courrousinge ! Le sceau de l'épreuve " + n + " est posé au mur du Dojo.");
    addGalleryPhoto(n, isTest);
    S.run = null;
    persist();
    // Conclusion du maître au retour de la Boule ; celle de
    // l'épreuve 7 enchaîne directement sur la scène « Le vœu ».
    playScene(ASSETS + "scene-maitre.webp", courrousingeScene(CONCLUSIONS[n]), function () {
      if (n === 7) { startFinale(isTest); return; }
      showCeremony(n);
    });
  }
  // Cérémonie de remise de la Boule (après la Conclusion du maître)
  function showCeremony(n) {
    const panel = $id("dj-scene");
    panel.classList.remove("hidden");
    panel.innerHTML =
      '<div class="dj-ceremony">' +
      '<img class="dj-ceremony-ball" src="' + ASSETS + "boule-" + n + '.webp" alt="Boule à ' + n + ' étoile(s)">' +
      '<div class="dj-ceremony-title">Épreuve ' + n + " accomplie !</div>" +
      '<div class="dj-ceremony-text">L\'équipe dépose la Boule à ' + n + " étoile" + (n > 1 ? "s" : "") + ' sur le cercle gravé, devant le maître qui ne peut pas la toucher.</div>' +
      '<img class="dj-ceremony-seal" src="' + ASSETS + "sceau-" + n + '.webp" alt="Sceau de l\'épreuve ' + n + '">' +
      '<div class="dj-ceremony-text">Le sceau de l\'épreuve ' + n + ' rejoint le mur du Dojo. Une photo souvenir a été ajoutée à ta Galerie.</div>' +
      '<button type="button" class="dj-btn dj-btn-main" id="dj-ceremony-ok">Revenir à l\'écran titre</button>' +
      "</div>";
    $id("dj-ceremony-ok").addEventListener("click", function () {
      panel.classList.add("hidden"); panel.innerHTML = "";
      renderTitle();
    });
  }
  // Photo souvenir : le plan de l'épreuve terminée, toutes pièces
  // allumées, rendu hors-écran puis versé dans la Galerie (patron
  // P.gallery de l'appli).
  function addGalleryPhoto(n, isTest) {
    try {
      const run = S.run;
      const savedLit = run.lit.slice(), savedVisited = run.visited.slice();
      run.lit = run.lit.map(function () { return true; });
      run.visited = run.visited.map(function () { return true; });
      const c = document.createElement("canvas");
      c.width = 560; c.height = 560;
      const ctx = c.getContext("2d");
      const cell = Math.floor(560 / run.map.size);
      drawMapInto(ctx, { size: run.map.size, cell: cell, ox: Math.floor((560 - cell * run.map.size) / 2), oy: Math.floor((560 - cell * run.map.size) / 2), W: 560, H: 560, t: 0 });
      run.lit = savedLit; run.visited = savedVisited;
      const id = "dojo-photo-" + n + "-" + Date.now();
      const entry = {
        id: id, missionId: null,
        title: (isTest ? "[Test] " : "") + "Épreuve " + n + " accomplie — Boule à " + n + " étoile" + (n > 1 ? "s" : ""),
        team: teamResidents().map(function (r) { return r.name; }),
        lieu: "Dojo", date: new Date().toISOString().slice(0, 10),
        img: c.toDataURL("image/jpeg", 0.85)
      };
      if (typeof P !== "undefined" && P) {
        if (!Array.isArray(P.gallery)) P.gallery = [];
        P.gallery.unshift(entry);
        if (isTest) S.test.galleryIds.push(id);
      }
    } catch (e) {}
  }
  // Chaîne complète de fin de saga (spec §11) : 7e Boule → « Le
  // vœu » → Épilogue A « Le premier repas » → Épilogue B « Le
  // premier matin » → arrivée de Courrousinge comme résident.
  // L'arrivée effective (fiche residents) relève du guetteur : le
  // module émet l'input joueur dédié et clôt son état — en mode
  // test, l'arrivée est seulement simulée (aucun input émis).
  function startFinale(isTest) {
    showScreenSafe("dojo-aventure");
    $id("dj-view-title").classList.add("hidden");
    $id("dj-view-game").classList.add("hidden");
    $id("dj-view-combat").classList.add("hidden");
    playScene(ASSETS + "scene-fin.webp", SCENE_VOEU, function () {
      playScene(ASSETS + "scene-epilogue-repas.webp", SCENE_EPILOGUE_A, function () {
        playScene(ASSETS + "scene-epilogue-matin.webp", SCENE_EPILOGUE_B, function () {
          if (isTest) {
            journalAdd("saga", "[Test] Saga terminée en simulation : l'arrivée de Courrousinge n'a pas été demandée (mode test).");
            persist();
            say("Saga terminée… en mode test : arrivée simulée, rien n'a été touché.");
            renderTitle();
            return;
          }
          S.sagaDone = true;
          S.courrousingeArrivalRequested = true;
          journalAdd("saga", "Le vœu a été prononcé. Courrousinge respire. Il rejoint le village comme résident — le dojo, lui, ouvre à l'aube.");
          if (typeof logInput === "function") {
            try {
              logInput("dojo_courrousinge_arrival", {
                dex: 979, name: "Courrousinge", species: "Courrousinge",
                axis: "combat", source: "aventure-dojo", saga: "boules-7"
              });
            } catch (e) {}
          }
          persist();
          say("Courrousinge rejoint le village ! Le module est clos : les 7 sceaux restent au mur.");
          renderTitle();
        });
      });
    });
  }

  /* ── Lecteur de scènes (illustration fixe + lignes) ──────────── */
  function playScene(imgSrc, lines, onDone) {
    const panel = $id("dj-scene");
    panel.classList.remove("hidden");
    let k = 0;
    function renderLine() {
      const line = lines[k];
      panel.innerHTML =
        '<div class="dj-scene-box">' +
        '<img class="dj-scene-img" src="' + imgSrc + '" alt="">' +
        '<div class="dj-scene-text"><div class="dj-scene-speaker">' + line[0] + "</div>" +
        '<div class="dj-scene-line">' + line[1] + "</div>" +
        '<div class="dj-scene-next">' + (k < lines.length - 1 ? "Toucher pour continuer ›" : "Toucher pour terminer ›") + "</div></div>" +
        "</div>";
      panel.querySelector(".dj-scene-box").addEventListener("click", function () {
        k++;
        if (k < lines.length) renderLine();
        else { panel.classList.add("hidden"); panel.innerHTML = ""; if (onDone) onDone(); }
      });
    }
    renderLine();
  }

  /* ── Journal des expéditions & mur des sceaux ────────────────── */
  function openPanel(html) {
    const panel = $id("dj-panel");
    panel.innerHTML = '<div class="dj-panel-box">' + html + '<button type="button" class="dj-btn dj-btn-main" id="dj-panel-close">Fermer</button></div>';
    panel.classList.remove("hidden");
    $id("dj-panel-close").addEventListener("click", function () {
      panel.classList.add("hidden"); panel.innerHTML = "";
    });
  }
  function openJournal() {
    buildDOM();
    const frags = S.fragments.slice().sort();
    let h = '<div class="dj-panel-title">Journal d\'expédition</div>';
    h += '<button type="button" class="dj-btn" id="dj-journal-replay">Revoir la scène d\'ouverture</button>';
    if (frags.length) {
      h += '<div class="dj-panel-sub">Fragments du journal de Courrousinge</div>';
      frags.forEach(function (n) {
        const fr = FRAGMENTS[n];
        h += '<div class="dj-fragment"><div class="dj-fragment-title">' + fr.titre + '</div><div class="dj-fragment-text">' +
          fr.texte.split("\n").map(function (l) { return "<p>" + l + "</p>"; }).join("") + "</div></div>";
      });
    }
    h += '<div class="dj-panel-sub">Chronique des épreuves</div>';
    if (!S.journal.length) h += '<div class="dj-journal-empty">Rien pour le moment. La première épreuve écrira la première page.</div>';
    h += S.journal.slice().reverse().map(function (e) {
      return '<div class="dj-journal-entry"><span class="dj-journal-tag">Épr. ' + e.dojo + "</span> " + e.text + "</div>";
    }).join("");
    openPanel(h);
    $id("dj-journal-replay").addEventListener("click", function () {
      $id("dj-panel").classList.add("hidden"); $id("dj-panel").innerHTML = "";
      playScene(ASSETS + "scene-ouverture.webp", SCENE_OUVERTURE, null);
    });
  }
  function openSceaux() {
    buildDOM();
    const obtenus = S.sagaDone ? [1, 2, 3, 4, 5, 6, 7] : S.boules;
    let h = '<div class="dj-panel-title">Le mur des sceaux</div><div class="dj-sceaux-grid">';
    for (let n = 1; n <= 7; n++) {
      const got = obtenus.indexOf(n) >= 0;
      h += '<div class="dj-sceau' + (got ? "" : " off") + '"><img src="' + ASSETS + "sceau-" + n + '.webp" alt="Sceau ' + n + '"><div>Épreuve ' + n + "</div></div>";
    }
    h += "</div><div class=\"dj-panel-note\">Un sceau par épreuve accomplie. Les sept sceaux racontent la saga entière.</div>";
    openPanel(h);
  }

  /* ── Initialisation ──────────────────────────────────────────── */
  function init() {
    loadState();
    buildDOM();
    watchLieu();
    injectButton();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  // Poignée d'accès (tests d'intégration + débogage console).
  window.DojoAventure = {
    open: openModule,
    state: function () { return S; },
    startRun: startRun,
    enterRoom: enterRoom,
    tapRoom: tapRoom,
    tryMove: tryMove,
    useBain: useBain
  };
})();
