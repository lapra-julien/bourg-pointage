/* ══════════════════════════════════════════════════════════════
   BOURG POINTAGE — V1
   Modèle (comme l'appli JDR avec Ryo) :
   - le MJ publie l'état du village dans Supabase (tables game_state,
     residents, missions, shop_offers, aparte_scripts — voir
     ../supabase/schema.sql) ; state.json reste le REPLI automatique
     si la base est injoignable.
   - le joueur a un état local (localStorage) : Potins, jauges, pointages,
     missions assignées, apartés vus. Chaque pointage est AUSSI journalisé
     dans la table player_inputs et l'état joueur est poussé dans
     player_state : c'est la boucle MJ bidirectionnelle. Hors ligne,
     l'état local fait foi et les écritures attendent dans une file
     locale, retentée à l'ouverture suivante.
   Aucune personnalité d'habitant n'existe dans ce code ni dans les
   données : les traits sont internes au MJ et ne se découvrent qu'en scènes.
   ══════════════════════════════════════════════════════════════ */
"use strict";

/* ── Résolveurs d'images officielles (même principe que l'appli Ryo :
      fichiers officiels PokeAPI/sprites, rien à héberger, toute espèce
      future se résout automatiquement) ─────────────────────────── */
const SPR = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon";
// Sprite « pixel » de village (style suiveur, Gén. III Émeraude — fichiers
// officiels utilisés par les applis JDR existantes). Le résolveur est
// isolé ici : le jour où un miroir stable des sprites overworld HG/SS
// est retenu, seule cette fonction change (voir INFRA.md).
const villageSprite = dex => `${SPR}/versions/generation-iii/emerald/${dex}.png`;
const officialArt   = dex => `${SPR}/other/official-artwork/${dex}.png`;
/* Poses « animé épuré » d'Okuba (choix du joueur, 2026-12-01) :
   pose 2 (bras croisés) par défaut, pose 6 (soupir) sur les
   répliques les plus sèches — voir OKUBA_SOUPIR_DEBUTS. L'ancien
   rendu 3D d'Okuba a été RETIRÉ DE PARTOUT le 2026-12-01
   (demande du joueur : « plus de Okuba 3D nulle part ») — scène
   d'ouverture, apartés et intros d'événement utilisent les poses. */
const OKUBA_POSE_BRAS = "assets/okuba-pose-bras.png";
const OKUBA_POSE_SOUPIR = "assets/okuba-pose-soupir.png";
/* Sprites « visual novel » d'Okuba (set de 6 expressions validé par
   le joueur le 2026-12-02, mode training) : utilisés dans les
   scènes quand une ligne d'Okuba porte un champ `expr` (événement
   rare « Apparition d'Okuba » des apartés à trois, écrit par le
   MJ). Bustes DÉTOURÉS sur fond transparent (work/
   gen-okuba-vn-assets.py) — jamais le rectangle crème d'origine
   sur le décor du plateau. Sans `expr` (ou valeur inconnue), les
   lignes d'Okuba gardent les poses ci-dessus. */
const OKUBA_VN_EXPRS = ["neutre", "sourire", "rire", "serieux", "surpris", "gene"];
const okubaVnArt = expr => "assets/okuba-vn/okuba-vn-" + (OKUBA_VN_EXPRS.includes(expr) ? expr : "neutre") + ".webp";
/* SETS DE TENUES D'OKUBA (2026-12-06, scènes d'intro/tutoriel) :
   en plus du set historique ci-dessus (training, résolu par
   okubaVnArt), deux sets complets détourés — « classique »
   (costume bleu nuit, 7 expressions dont la pose spéciale
   « tampon », qui n'existe QUE dans ce set) et « sport » (tenue
   d'entraînement du Dojo, neutre/sourire). Résolution : le script
   d'une scène peut porter `okubaSet` ("classique" | "sport"),
   et chaque ligne peut le surcharger par son propre `okubaSet` ;
   l'expression de la ligne (`expr`, défaut « neutre ») se résout
   DANS le set — expression absente du set → « neutre » du set.
   Sans aucun `okubaSet` (toutes les scènes déposées avant ce
   jour), le comportement historique s'applique tel quel : poses
   corps entier, ou set training quand la ligne porte `expr`.
   Voir okubaSetArt et la branche « okuba » de speakerArt. */
const OKUBA_SETS = {
  classique: { dir: "assets/okuba-vn-classique/", prefix: "okuba-vn-classique-", exprs: ["neutre", "sourire", "rire", "serieux", "surpris", "gene", "tampon"] },
  sport: { dir: "assets/okuba-vn-sport/", prefix: "okuba-vn-sport-", exprs: ["neutre", "sourire"] }
};
const okubaSetArt = (set, expr) => { const s = OKUBA_SETS[set]; if (!s) return null; const e = s.exprs.includes(expr) ? expr : "neutre"; return s.dir + s.prefix + e + ".webp"; };

const AXES = ["combat", "plante", "eau", "psy"];
/* Ordre canonique d'AFFICHAGE des axes (en-tête) : les 9 axes du
   jeu, actifs ou non. La zone des jauges de l'en-tête est pilotée
   par les DONNÉES (voir renderBandeau) : cet ordre ne sert qu'à
   trier l'affichage, jamais à décider ce qui s'affiche. */
const AXES_ORDER = ["combat", "plante", "eau", "psy", "electrik", "spectre", "sol", "normal", "feu"];
/* GRANDS CHANTIERS — ASPECTS DE VIE (refonte du joueur, 2026-12-03) :
   l'ordre figé des déblocages est ABANDONNÉ. Le joueur choisit
   l'aspect de vie qu'il veut améliorer ; chaque aspect vise un axe
   encore verrouillé et son lieu. La fenêtre de choix (overlay
   #chantier-overlay) ne liste que les aspects dont l'axe n'est pas
   encore débloqué (axisUnlocked). Le choix émet l'input
   `chantier_choix { id, axis, requestedAt, gameDate }` et pose
   P.chantierChoice ; le guetteur publie ensuite le Grand Chantier
   correspondant au tableau (difficulté crescendo selon le rang de
   déblocage : durée 1→5 jours plafond, équipe = moitié du village,
   compétences requises choisies parmi celles des résidents présents,
   somme des compétences requises = taille d'équipe). */
const CHANTIER_ASPECTS = [
  { axis: "spectre",  aspect: "Mieux dormir",                   lieu: "La chambre", emoji: "🛏️" },
  { axis: "electrik", aspect: "Marcher davantage",              lieu: "Le moulin",  emoji: "🌾" },
  { axis: "normal",   aspect: "Reprendre contact avec les gens", lieu: "Le salon",   emoji: "🛋️" },
  { axis: "feu",      aspect: "Cuisiner maison",                lieu: "La cuisine", emoji: "🍳" },
  { axis: "sol",      aspect: "Mettre de l'ordre chez moi",     lieu: "L'atelier",  emoji: "🔨" }
];
const $  = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

/* ── État ─────────────────────────────────────────────────────── */
let MJ = null;      // état publié par le MJ (state.json)
let P  = null;      // état joueur (localStorage)
const LS_KEY = "bourgPointage.joueur.v1";

function defaultPlayer() {
  return {
    potins: MJ.village.startingPotins,
    gauges: { combat: 0, plante: 0, eau: 0, psy: 0 },
    arrivalsPending: 0,
    mjRevision: 0,         // révision des corrections MJ adoptées depuis la base (voir syncPlayerFromMJ)
    _fresh: true,          // état créé par défaut, jamais synchronisé : il adopte l'état de la base dès qu'il existe (voir syncPlayerFromMJ)
    openingSeen: false,
    dayLog: [],            // {date, label, potins}
    meals: [],             // journal des repas du jour : {id, date, label, mode:'habituel'|'autre'|'rien'|'proteine'|'photo'|'procuration' (+ anciennes 'curseur'), slot, template/kcal/prot ou tiles/quantite, potins, at, source?, junk?} — jugés en fin de journée par le MJ (aucun point de jauge immédiat). SOURCE UNIQUE des entrées du jour (verrouillage des créneaux, 2026-12-06) : les pointages par PROCURATION (chat Muse / guetteur) y écrivent aussi leur entrée (mode "procuration", source "procuration", kcal/prot explicites) dans la même écriture que le provisoire — voir le filet « journal des repas » de syncPlayerFromMJ et INFRA.md. Un créneau matin/midi/soir porteur d'une entrée du jour est VERROUILLÉ (aucun second ajout, quel que soit le canal) ; les snacks (slot "snack", drapeau junk pour la junk food) et la boisson protéinée ne verrouillent jamais rien.
    mealsDeleted: [],      // VERROUILLAGE DES CRÉNEAUX (2026-12-06) — TOMBSTONES des entrées de repas supprimées par le joueur (ids) : champ propre au joueur, le MJ ne l'écrit jamais ; filet d'adoption par UNION dans syncPlayerFromMJ — toute adoption retire de meals les ids tombstonés, donc une entrée supprimée (procuration comprise) ne ressuscite JAMAIS et son créneau reste déverrouillé (même patron que galleryDeleted).
    provisional: null,     // score provisoire écrit par le MJ : {gameDate, kcalEst, proteinEst, mealsCount, updatedAt}
    dayResults: null,      // résultats définitifs de la veille écrits par le MJ : {gameDate, plante, combatProteines, note}
    dayResultsSeen: null,  // gameDate du dayResults déjà marqué « Vu » par le joueur (2026-12-02) — champ propre au joueur, le MJ ne le touche pas ; la carte « Résultats d'hier » de l'accueil a été SUPPRIMÉE le 2026-12-06 (épuration de l'accueil) : le champ et son filet d'adoption subsistent pour compatibilité, sans effet d'affichage
    event: null,           // événement à palier en cours, écrit par le MJ : {id, title, intro:[{speaker|name, text}], startsAt, endsAt, missionId, status:'actif'|'termine'|'expire'}
    eventScenes: [],       // scènes de conclusion d'événements écrites par le MJ : {id, eventId, title, script, at, watched?}
    eventSeen: { intro: {}, finale: {}, card: {} }, // SCÈNES D'ÉVÉNEMENT INMANQUABLES (2026-12-02) — drapeaux « vu » des scènes prioritaires : { intro: {eventId: true}, finale: {eventId: true} }, posés par l'appli à la lecture complète (voir checkEventScenes) — champ propre au joueur, pré-semé par le MJ pour l'intro d'ev1 déjà lue ; filet d'adoption par UNION (un « vu » ne se perd jamais, voir syncPlayerFromMJ). Bucket « card » ajouté le 2026-12-06 (épuration de l'accueil étendue) : { card: {eventId: true} } posé au clic « Découvrir » de la carte d'accueil — avec « intro », il marque l'événement CONSULTÉ (voir eventConsulte)
    eventFinale: {},       // résolutions d'événement écrites par le MJ PENDANT l'événement : { [eventId]: { outcome:'success'|'expired', scene:{title, lines:[{speaker, text}]}, photo:<id d'entrée gallery>|null, preparedAt } } — LECTURE SEULE côté appli ; révélées seulement quand l'événement n'est plus actif, et la photo référencée reste masquée dans la Galerie jusqu'à la lecture de la finale (voir hiddenEventPhotoIds)
    missions: {},          // id -> {status:'encours'|'terminee', team:[ids] (ancien format : assignee seul), startedAt, endsAt, doneAt}
    celebratedMissions: [], // ids des missions terminées déjà célébrées par la carte « Mission terminée » de l'accueil (affichée UNE seule fois par mission) — champ propre au joueur, le MJ ne le touche pas
    claimedMissions: [], // ids des missions dont la récompense a été RÉCUPÉRÉE, tous chemins confondus (carte de célébration, carte « Pendant ton absence », versement immédiat du ticker en pleine session) — champ propre au joueur ; filet d'adoption dans syncPlayerFromMJ : une récompense récupérée ne redevient jamais récupérable
    missionStories: {},  // POP-UP DE FIN DE MISSION (2026-12-02) — récits écrits par le MJ DÈS LE DÉPART de chaque mission : { [missionId]: { title, text, writtenAt } } où text est une NARRATION EN PROSE (paragraphes séparés par des sauts de ligne — les scènes dialoguées façon visual novel sont réservées aux apartés) — LECTURE SEULE côté appli : le récit ne porte AUCUN montant, le bloc des gains est calculé par l'appli à l'affichage (voir missionStoryGainsHTML)
    missionStorySeen: [], // ids des missions dont la pop-up d'histoire a déjà été montrée — champ propre au joueur, le MJ ne le touche pas ; filet d'adoption par union dans syncPlayerFromMJ (une pop-up montrée ne réapparaît jamais ; l'histoire reste relisible tant que la récompense n'est pas récupérée)
    quiz: { nextAt: null }, // QUIZ D'OKUBA (2026-12-01) — champ propre au joueur : nextAt = fin du délai d'1 h entre deux quiz (null = prêt). SANS RÉSERVE (règle du joueur, 2026-12-05) : un colis gagné sans équipe éligible est PERDU — les anciens champs reserve / reserveDeleted ont disparu ; les normalisations et le filet d'adoption les ÉCARTENT de tout état chargé, de sorte que la prochaine sauvegarde les efface de la base.
    cards: { owned: [], totalDrawn: 0 }, // BOOSTERS DE CARTES JAPONAISES (2026-12-02) — champ propre au joueur : owned = ids des cartes du catalogue MJ possédées (jamais de doublon, par construction du tirage) ; totalDrawn = nombre total de cartes tirées
    currentSet: 1,         // PASSAGE DE SET (2026-12-02) — pointeur du set EN COURS : les boosters de la boutique et les colis cartes (egaree/duo) ne tirent QUE dans ce set ; écrit par le MJ (guetteur, à la récupération de la mission d'ouverture du set suivant) ; l'appli ne le modifie jamais. Défaut 1 ; filet d'adoption : le maximum gagne (le pointeur n'avance jamais en arrière)
    pauseMode: { active: false, since: null }, // MODE PAUSE / ABSENCE (2026-12-02) — interrupteur de l'écran des saisies : { active, since (ISO de l'activation, null si inactif) } ; filet d'adoption : absent → inactif. Quand il est actif, le GUETTEUR fige les horloges de conséquences et les événements (voir INFRA) ; côté appli : bandeau d'accueil, pointages toujours possibles. Chaque bascule est journalisée (input mode_pause)
    poidsCibleKg: null,    // POIDS CIBLE (décision du joueur n°39, 2026-12-06) — objectif de poids en kg, affiché comme ligne d'arrivée sur la courbe « Ma progression » ; posé initialement par le MJ en base (75 kg chez Julien), MODIFIABLE par le joueur dans l'écran « Ma progression » ; null = aucun objectif (aucune ligne). Normalisation : nombre fini > 0, sinon null (voir normPoidsCible) — jamais de valeur par défaut inventée.
    poidsCibleKgAt: null,  // horodatage ISO de la dernière modification de poidsCibleKg FAITE PAR LE JOUEUR dans l'appli (null tant qu'il ne l'a jamais modifié ici) ; filet d'adoption dans syncPlayerFromMJ : une modification locale horodatée gagne face à un état distant qui ne porte pas d'horodatage plus récent (voir le filet « poids cible »).
    dojoProteinesMode: "perte", // BOUTON DOJO PROTÉINES (décision du joueur n°31, 2026-12-06) — "perte" (défaut) ou "masse" ; ne change QUE le ratio du seuil de protéines quotidien : perte = 1,3 g/kg, masse = 1,8 g/kg, appliqués au poids le plus récent du weightLog (voir proteinesSeuil). Petit contrôle discret en bas de l'écran du Dojo. Le guetteur lit ce champ pour juger le point Combat-protéines (voir INFRA, entrée du 2026-12-06).
    cardStats: {},         // MAÎTRISE PAR CARTE (2026-12-02) — champ propre au joueur, le MJ ne l'écrit jamais : id de carte -> { seen, ok, ko, streak, dirs:[directions réussies dans la série], mastered, fragile, everMastered, lostMastery } ; alimenté EN DIRECT par la révision libre, l'examen et le quiz (voir recordCardResult) ; filet d'adoption dans syncPlayerFromMJ (l'entrée la plus avancée gagne, par carte)
    trophies: { sets: {} }, // TROPHÉES PAR SET (2026-12-02, validés par le joueur ; structure PAR SET depuis le passage de set) — champ propre au joueur : { sets: { [set]: { unlocked: { [trophyId]: dateISO } } } } ; l'ancien format plat { unlocked: {...} } (les trophées du Set 1) est MIGRÉ sous le set 1 par normTrophies() ; déblocage + crédit de récompense UNE seule fois par checkTrophies() ; filet d'adoption par UNION PAR SET dans syncPlayerFromMJ (un trophée débloqué ne se reperd ni ne se recrédite jamais)
    freeBoosters: 0,       // boosters OFFERTS en attente (récompense du trophée « Set complet — collection ») : consommés EN PRIORITÉ à l'achat d'un booster (prix 0 Baie) ; NON CUMULABLES, plafond global 1 (règle du joueur, 2026-12-29) ; à l'adoption, la valeur de la BASE fait foi (ancien filet « le maximum gagne » supprimé pour ce compteur : il ressuscitait un crédit fantôme)
    freeAparte25: 0,       // apartés OFFERTS au palier 25 en attente (récompense du trophée « Set complet — maîtrise ») : consommés à la demande d'un aparté de palier 25 (aucun débit de Potins) ; filet d'adoption : le maximum gagne
    trophyRecoveries: 0,   // RÉCUPÉRATIONS de maîtrise (trophées spéciaux) : nombre de cartes redevenues maîtrisées après avoir PERDU leur maîtrise (suivi par carte via cardStats[].lostMastery, compté ici au regain) ; filet d'adoption : le maximum gagne
    tickets: [],           // TICKETS DE CAISSE REPAS (2026-12-02) — l'appli ajoute { id, at, status:"pending" } à l'envoi (voir sendMealTicket) ; le MJ complète ensuite l'entrée EN PLACE : status "done" + result { items:[{name,kcal,prot}], totalKcal, totalProt, estimated, note } ou status "unreadable" (+ note) ; filet d'adoption : union par id, l'entrée distante fait foi pour les ids partagés (c'est elle qui porte le résultat)
    baies: 40,             // BAIES (2026-12-02) — deuxième ressource, séparée des Potins : la monnaie des BOOSTERS (40 Baies le paquet), gagnée par l'étude du japonais (crédits MJ) et les missions (rewardBaies). 40 = le cadeau de lancement (un premier booster offert), posé une seule fois à la première initialisation du champ (voir loadPlayer et le filet d'adoption)
    quizPool: [],          // stock de questions du quiz, écrit par le MJ dans l'état partagé : [{q, choices:[4], answer, notion}] — l'appli CONSOMME la question affichée (seule écriture qu'elle fait sur ce champ MJ)
    quizConsumed: [],      // textes des questions déjà consommées (filet anti-résurrection à l'adoption MJ) — champ propre au joueur
    returnScenes: [],      // scènes de retour des colis lettre/potin, écrites par le MJ : [{id, missionId, kind:'lettre'|'potin', title, script?, text?, at, watched?}] — l'appli ne pose que le drapeau watched
    gallery: [],           // photos des colis photo, écrites par le MJ : [{id, missionId, title, team:[noms], lieu, date, img}] — lecture seule côté appli
    galleryDeleted: [],    // LOT GALERIE (2026-12-02) — TOMBSTONES des photos supprimées par le joueur (ids) : champ propre au joueur, le MJ ne l'écrit jamais ; filet d'adoption par UNION dans syncPlayerFromMJ — toute adoption retire de gallery les ids tombstonés, donc une photo supprimée ne ressuscite JAMAIS (voir deleteGalleryPhoto)
    pokedexSeen: [],       // POKÉDEX (2026-12-01) : dexIds rencontrés HORS catalogue (visiteurs d'événements…), écrits par le MJ dans l'état partagé — lecture seule côté appli, absent = ignoré
    shopOffset: 0,
    shopSelection: null,   // BASSIN D'APARTÉS (2026-12-02) — sélection d'offres TIRÉE dans le bassin de titres MJ (MJ.aparteTitles) : [{id, title, imposed, tier, price, ultra}] (tier = palier 25/35/45, price = prix de BASE du palier — grille 2026-12-03 : 25/40/65/95, puis 40/65/95 depuis la suppression du palier 15 le 2026-12-06) ; champ propre au joueur, le MJ ne l'écrit jamais (filet d'adoption dans syncPlayerFromMJ) ; null = pas encore tirée (tirage au premier affichage de la boutique) ; ignoré si le bassin est absent (repli : MJ.shop.offers + shopOffset)
    aparteDay: { date: null, count: 0 }, // CHAMP DORMANT (2026-12-03 au soir) — ancien compteur des « prix progressifs » des apartés, ABOLI par la décision « prix fixes » du joueur : il n'est plus ni lu ni écrit pour tarifer (les prix sont fixes 25/40/65/95) ; il reste dans l'état pour compatibilité des anciens instantanés, et son filet d'adoption historique est conservé tel quel
    watched: [],           // {scriptId, title, date}
    pendingApartes: [],    // demandes d'aparté en attente du MJ : {id, offerId, firstId, secondId, tier, title, requestedAt}
    readyApartes: [],      // apartés livrés (stock immédiat ou écrits par le MJ) : {id, requestId?, title, firstId, secondId, tier, script, readyAt, watched} — script.choix optionnel (2026-12-28) : {texte, options:[{id, label, lignes, relationChange?, fil?}]} = choix du joueur en pleine scène, branches écrites par le MJ ; l'appli journalise aparte_choix et pose choixFait sur l'entrée
    filsActifs: [],        // FILS DURABLES DES APARTÉS (2026-12-28, décision du joueur) — fils nés d'un aparté (promesse, dette, objet confié, secret, pari, rendez-vous) suivis par le MJ : {id, type, duo:[idA,idB], resume, creeLe, statut:"actif"|"resolu", resolution?, resoluLe?} ; écrits par le MJ SEUL (fusion), l'appli ne fait que les afficher (fin de scène + section « Fils en cours » des Archives) ; filet d'adoption : l'état adopté fait foi (aucune écriture locale)
    feteRequest: null,     // FÊTE DU VILLAGE (2026-12-03) — demande de Fête en préparation chez le MJ : {id, requestedAt, gameDate, price} posé par l'appli à l'achat (prix par habitant débité : 50 Potins × résidents présents, plafond 600) ; le MJ le lit dans player_state/player_inputs (kind fete_request) et l'efface en livrant la Fête dans readyFetes ; filet d'adoption dans syncPlayerFromMJ (une demande locale non livrée n'est jamais perdue)
    chantierChoice: null,  // GRANDS CHANTIERS — CHOIX DU JOUEUR (2026-12-03, refonte) : {id, axis, requestedAt, gameDate} posé par l'appli quand le joueur choisit un aspect de vie dans la fenêtre « Améliorer ma qualité de vie » (input kind chantier_choix) ; le guetteur publie alors le Grand Chantier de l'axe choisi au tableau (difficulté crescendo selon le rang de déblocage) ; filet d'adoption dans syncPlayerFromMJ : le choix survit tant qu'aucun Grand Chantier n'est au tableau (dispo/en cours), il est soldé dès qu'un chantier paraît.
    chantiersRetires: [],  // GRANDS CHANTIERS — « PAS MAINTENANT » (2026-12-06, demande du joueur) : chantiers NON lancés renvoyés dans la liste par le joueur : [{id, axis}] ; champ propre au joueur, le MJ ne l'écrit jamais ; filet d'adoption par UNION par id dans syncPlayerFromMJ ; les missions chantier listées ici sont FILTRÉES du catalogue local (appliquerRetraitsChantiers) tant qu'elles ne sont ni en cours ni récupérées — la carte disparaît, la bande de choix réapparaît ; re-choisir l'aspect d'un axe lève le retrait de cet axe (chooseChantierAspect). Aucun coût, aucune pénalité, autant de fois qu'on veut.
    reserveChoiceSent: null, // DÉPART / PLAFOND 5 PAR TYPE (2026-12-03, refonte) — filet anti-réémission du choix de départ : { axis, residentId, at } posé par l'appli quand elle émet l'input reserve_choice ; tant qu'il est présent pour l'axe du choix en attente, l'appli ne réémet pas. Filet d'adoption dans syncPlayerFromMJ : une réponse MJ qui SOLDE le choix (pendingReserveChoice disparu) l'efface ; une réponse qui le CONTREDIT (choix toujours en attente sur le même axe) le conserve.
    departAnnounced: null, // DÉPART ANNONCÉ (2026-12-03, amendement joueur) — suivi LOCAL de l'annonce : { axis, residentId, at } posé par l'appli à l'émission du choix de départ (emitDepartChoice, en même temps que le filet reserveChoiceSent) ; il survit au solde du choix en attente côté MJ (réserveChoiceSent, lui, s'efface alors) et ne s'efface que lorsque l'entrée readyDepartures CORRESPONDANTE arrive (departedId apparié — voir le filet d'adoption et renderDepartureCard) : tant qu'il est présent sans scène livrée, l'accueil affiche la carte « Départ annoncé » (état en préparation, aucun bouton de scène). Cas newcomerLeft : l'entrée livrée peut n'avoir AUCUN script (confirmText seul) — l'annonce s'efface pareil et le petit mot s'affiche directement, sans état « annoncé » prolongé.
    readyDepartures: [],   // SCÈNES D'ÉCHANGE / DÉPARTS (2026-12-03) — scènes livrées par le guetteur quand un départ est appliqué : {id, departedId, departedName, arrivedId, arrivedName, newcomerLeft, confirmText, script:{lines:[...]}, readyAt, watched} — l'appli ne pose que le drapeau watched ; filet d'adoption par union par id, watched local prioritaire (même patron que readyVisites).
    readyArrivals: [],     // SCÈNES D'INTRODUCTION DES ARRIVÉES (2026-12-05, demande du joueur) — chaque arrivée (jauge ou ambassadeur de Grand Chantier) s'accompagne d'une scène d'accueil livrée par le guetteur : {id, residentId, residentName, axis, title, script:{title, lines, pair}, readyAt, watched} — l'appli ne pose que le drapeau watched ; carte d'accueil « Un nouvel habitant est arrivé ! » tant qu'une entrée n'est pas watched, rejeu ensuite ; filet d'adoption par union par id, watched local prioritaire (même patron que readyDepartures).
    readyBranchChoices: [], // SCÈNES DE CHOIX D'EMBRANCHEMENT D'ÉVOLUTION (2026-12-29, décision du joueur) — quand un résident dont l'évolution comporte un embranchement (Ortide → Rafflesia/Joliflor, Tarsal/Kirlia → Gardevoir/Gallame) a dépassé la MOITIÉ des XP requis pour son jalon, le guetteur dépose une petite scène Okuba ↔ le Pokémon : {id, residentId, residentName, jalon, script:{title, lines, pair, choix:{texte, options:[{id, label, evolvesToDex, lignes}]}}, readyAt, watched, choixFait} — à la fin de la scène, le JOUEUR choisit l'embranchement DANS L'APPLI (input branch_choice journalisé, choixFait posé sur l'entrée) ; le MJ prépare ensuite le kit d'évolution avec l'embranchement choisi. Filet d'adoption par union par id, watched et choixFait locaux prioritaires (même patron que readyArrivals).
    readyBilans: [],       // BILANS HEBDOMADAIRES (2026-12-05, validés par le joueur) — rapport « façon Pokémon Sleep » déposé chaque lundi par le guetteur : {id, weekLabel, title, script:{title, lines}, chart:{points:[{d, kg}], startKg}|null, focus:{sante, social}, readyAt, watched} — scène VN d'Élise et Romain (Institut Sommeil & Vie), courbe de poids affichée DANS la scène (speaker « courbe »), panneaux de données persistants (speaker « donnees », items) ; l'appli ne pose que le drapeau watched ; signal = le stand de l'Institut sur la place du village tant qu'un bilan n'est pas regardé (carte d'accueil supprimée le 2026-12-05 au soir), encadré « Focus de la semaine » (focus du plus récent) sur l'accueil, puis Archives « Carnet de santé » ; filet d'adoption par union par id, watched local prioritaire (même patron que readyArrivals). Aucune récompense, jamais.
    readyScenes: [],       // SCÈNES LIBRES (2026-12-06) — scènes déposées par le MJ hors des mécaniques dédiées (scène d'introduction, scène tutoriel, scènes spéciales) : {id, title, kindLabel, script:{title, lines, okubaSet?}, readyAt, watched} — l'appli ne pose que le drapeau watched ; carte d'accueil tant qu'une entrée n'est pas regardée, DISPARUE dès la lecture (épuration de l'accueil, décision du joueur du 2026-12-06), rejeu depuis les Archives (ruban « 🎬 Scène ») ; filet d'adoption par union par id, watched local prioritaire (même patron que readyBilans).
    mailboxLetters: [],    // BOÎTE AUX LETTRES (2026-12-03) — lettres des partis livrées par le guetteur : {id, departId, fromId, fromName, numero (1|2|3), title, text, deliveredAt, read} — l'appli ne pose que le drapeau read ; filet d'adoption par union par id, read local prioritaire.
    readyVisites: [],      // VISITES SURPRISE (2026-12-03) — visites de PNJ livrées par le MJ : {id, npcId, npcName, milestoneKg, npcSprite, script:{title, lines}, gift:{kind:"standard"}|{kind:"voucher", voucherId}, readyAt, watched} — l'appli ne pose que le drapeau watched ; carte d'accueil sans nom de PNJ tant qu'une visite n'est pas watched ; après visionnage, rejouable depuis l'album de souvenirs
    feteVouchers: [],      // BONS DE FÊTE GRATUITE (2026-12-03) — bons offerts lors des visites surprise à palier multiple de 4 kg : {id, npcId, npcName, milestoneKg, receivedAt} — échangés à la Boutique contre une Fête gratuite (feteRequest price 0, invité = le PNJ du bon)
    readyFetes: [],        // FÊTES LIVRÉES par le MJ : {id, requestId?, title, script:{title, lines}, closerPairs:[[idA,idB]…], readyAt, watched} — l'appli ne pose que le drapeau watched ; bouton « Démarrer la fête » sur l'accueil tant qu'une entrée n'est pas watched ; après visionnage, rejouable depuis l'album de souvenirs
    fetesDeleted: [],      // TOMBSTONES des Fêtes retirées par le MJ (ids, 2026-12-19) : filet d'adoption par UNION dans syncPlayerFromMJ — toute adoption retire de readyFetes les ids tombstonés, donc une Fête retirée (ancienne version remplacée par une refonte) ne ressuscite JAMAIS depuis la copie locale (même patron que mealsDeleted / galleryDeleted).
    okubaCostume: null,    // costume d'Okuba du jour, constaté par l'appli : {date, costume} (traçabilité en base — voir « Costumes d'Okuba »)
    costumeLines: null,    // phrases des costumes rares, écrites par le MJ dans l'état partagé : {costumeId: [10 textes]} — lues par l'appli, jamais modifiées par elle
    exam: null,            // examen JLPT du jour, écrit par le MJ dans l'état partagé : {gameDate, title?, questions:[{q, choices:[4], answer, notion}]} — lu par l'appli, jamais généré par elle
    examResults: [],       // résultats des examens terminés par le joueur : {gameDate, score, total, missed:[notions], answers:[idx], at} — une entrée par journée
    history: [],           // historique quotidien écrit par le MJ (player_state) : {d, psy, exam, effort, eau, kcal, prot, plante, junkSnacks} — LU par l'écran « Ma progression », jamais écrit par l'appli ; junkSnacks (2026-12-06) = nombre d'écarts junk food du jour, compté par le MJ à la clôture depuis les entrées du journal portant junk === true (traçage seul, aucune sanction)
    weightLog: [],         // pesées {d, kg} (player_state) — écrites par le MJ ou par le joueur via l'encart « Ma pesée » de la Pointeuse (2026-12-07) ; lues par « Ma progression », le bilan et les visites surprise
    pushSubs: [],          // RAPPEL DU SOIR (2026-12-07) — abonnements push de SES appareils : [{endpoint, keys:{p256dh, auth}, ua, updatedAt}] ; écrits par l'appli seule (activation/désactivation à la Pointeuse), lus par l'envoi de 23h30
    stamps: {},            // anti-abus : axe -> {date, label} du dernier pointage (Boisson/Effort/Japonais : 1/jour)
    solEfforts: { date: null, list: [] }, // SOL (PRÉ-CÂBLAGE AXES FUTURS, 2026-12-02) — efforts exceptionnels cochés aujourd'hui : {date, list:[clés]} ; aucun point à l'entrée, jugement MJ à la clôture (somme des valeurs validées) ; filet d'adoption par union (voir preserveTodayFuture)
    normalContacts: { date: null, count: 0 }, // NORMAL (PRÉ-CÂBLAGE, 2026-12-02) — contacts retrouvés du jour : {date, count} (3 pts chacun, max 2/jour) ; filet d'adoption : le compteur le plus avancé du jour gagne
    energie: { date: null, niveau: null }, // NORMAL (PRÉ-CÂBLAGE, 2026-12-02) — traceur d'énergie du jour : {date, niveau 1–5} ; 0 point, simple suivi (courbe dans « Ma progression »), modifiable dans la journée ; filet d'adoption : un niveau local du jour ne se perd pas
    lastGymDate: null,     // journée de jeu de la dernière séance à la salle déclarée — ANCRE du prix compte à rebours de la séance (voir gymPrice)
    gymCountdownStart: null, // journée de jeu où le compte à rebours du prix de la salle a démarré (posée au premier calcul du prix, tant qu'aucune séance n'a été déclarée) — ancre initiale, supplantée par lastGymDate dès la première séance
    createdAt: new Date().toISOString()
  };
}
/* SAUVEGARDE LOCALE TOLÉRANTE AU QUOTA (correctif du 2026-12-21,
   v2 du même jour) : l'état complet dépasse le plafond du
   localStorage (≈5 Mo, dont ≈3,5 Mo de photos de Galerie en
   dataURL) — setItem levait alors une exception qui tuait
   l'action en cours (lancement de mission journalisé mais jamais
   appliqué : ni affichage, ni message).
   v1 (écarter les photos de la copie locale) a été RETIRÉE le
   jour même : au redémarrage, l'état local allégé devenait la
   source poussée vers la base et vidait les photos côté serveur.
   v2 : si l'écriture locale échoue, la copie locale est SUPPRIMÉE
   — au prochain démarrage, l'appli repart « fraîche » et ADOPTE
   l'état complet de la base (filet du 2026-12-01 : un état frais
   n'impose jamais son état vierge). L'état en mémoire n'est
   JAMAIS allégé, et la synchronisation part dans tous les cas :
   aucune action ne meurt plus sur une sauvegarde locale, et
   aucune copie tronquée ne peut plus remonter vers la base. */
function save() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(P)); }
  catch (e) {
    try { localStorage.removeItem(LS_KEY); } catch (e2) { /* stockage local indisponible : la synchro Supabase ci-dessous reste le filet */ }
  }
  scheduleSbSync();
}
function loadPlayer() {
  try { const raw = localStorage.getItem(LS_KEY); if (raw) { P = JSON.parse(raw); if (!P.stamps) P.stamps = {}; if (typeof P.mjRevision !== "number") P.mjRevision = 0; if (!Array.isArray(P.pendingApartes)) P.pendingApartes = []; if (!Array.isArray(P.readyApartes)) P.readyApartes = []; if (!Array.isArray(P.filsActifs)) P.filsActifs = []; if (!("feteRequest" in P)) P.feteRequest = null; if (!("chantierChoice" in P)) P.chantierChoice = null; P.chantiersRetires = normChantiersRetires(P.chantiersRetires); if (!("reserveChoiceSent" in P)) P.reserveChoiceSent = null; if (!("departAnnounced" in P)) P.departAnnounced = null; if (!("departAnnounced" in P)) P.departAnnounced = null; if (!Array.isArray(P.readyFetes)) P.readyFetes = []; if (!Array.isArray(P.fetesDeleted)) P.fetesDeleted = []; if (!Array.isArray(P.readyVisites)) P.readyVisites = []; if (!Array.isArray(P.readyDepartures)) P.readyDepartures = []; if (!Array.isArray(P.readyArrivals)) P.readyArrivals = []; if (!Array.isArray(P.readyBranchChoices)) P.readyBranchChoices = []; if (!Array.isArray(P.readyBilans)) P.readyBilans = []; if (!Array.isArray(P.readyScenes)) P.readyScenes = []; if (!Array.isArray(P.mailboxLetters)) P.mailboxLetters = []; if (!Array.isArray(P.feteVouchers)) P.feteVouchers = []; if (!Array.isArray(P.meals)) P.meals = []; if (!Array.isArray(P.mealsDeleted)) P.mealsDeleted = []; if (!("event" in P)) P.event = null; if (!Array.isArray(P.eventScenes)) P.eventScenes = []; if (!("costumeLines" in P)) P.costumeLines = null; if (!("okubaCostume" in P)) P.okubaCostume = null; if (!("exam" in P)) P.exam = null; if (!Array.isArray(P.examResults)) P.examResults = []; if (!Array.isArray(P.history)) P.history = []; if (!Array.isArray(P.weightLog)) P.weightLog = []; if (!Array.isArray(P.celebratedMissions)) P.celebratedMissions = []; if (!Array.isArray(P.claimedMissions)) P.claimedMissions = []; if (!P.missionStories || typeof P.missionStories !== "object" || Array.isArray(P.missionStories)) P.missionStories = {}; if (!Array.isArray(P.missionStorySeen)) P.missionStorySeen = []; if (!P.quiz || typeof P.quiz !== "object") P.quiz = { nextAt: null }; P.quiz = { nextAt: P.quiz.nextAt || null }; /* RÉSERVE SUPPRIMÉE (2026-12-05) : reserve/reserveDeleted d'un ancien état sont écartés — la prochaine sauvegarde les efface de la base */ if (!("shopSelection" in P)) P.shopSelection = null; if (!P.cards || typeof P.cards !== "object") P.cards = { owned: [], totalDrawn: 0 }; if (!Array.isArray(P.cards.owned)) P.cards.owned = []; if (typeof P.cards.totalDrawn !== "number") P.cards.totalDrawn = P.cards.owned.length; if (!P.cardStats || typeof P.cardStats !== "object" || Array.isArray(P.cardStats)) P.cardStats = {}; if (!Array.isArray(P.tickets)) P.tickets = []; P.trophies = normTrophies(P.trophies); P.pauseMode = normPauseMode(P.pauseMode); P.poidsCibleKg = normPoidsCible(P.poidsCibleKg); if (typeof P.poidsCibleKgAt !== "string" || !P.poidsCibleKgAt) P.poidsCibleKgAt = null; P.dojoProteinesMode = normDojoProteinesMode(P.dojoProteinesMode); if (typeof P.currentSet !== "number" || !Number.isFinite(P.currentSet) || P.currentSet < 1) P.currentSet = 1; if (typeof P.freeBoosters !== "number") P.freeBoosters = 0; if (typeof P.freeAparte25 !== "number") P.freeAparte25 = 0; if (typeof P.trophyRecoveries !== "number") P.trophyRecoveries = 0; if (typeof P.baies !== "number") P.baies = 40; if (!Array.isArray(P.quizPool)) P.quizPool = []; if (!Array.isArray(P.quizConsumed)) P.quizConsumed = []; if (!Array.isArray(P.returnScenes)) P.returnScenes = []; if (!Array.isArray(P.gallery)) P.gallery = []; if (!Array.isArray(P.galleryDeleted)) P.galleryDeleted = []; if (!Array.isArray(P.pokedexSeen)) P.pokedexSeen = []; if (!("gymCountdownStart" in P)) P.gymCountdownStart = null; if (!("lastGymDate" in P)) P.lastGymDate = null; if (!("dayResultsSeen" in P)) P.dayResultsSeen = null; if (!P.eventFinale || typeof P.eventFinale !== "object" || Array.isArray(P.eventFinale)) P.eventFinale = {}; P.eventSeen = normEventSeen(P.eventSeen); if (!P.solEfforts || typeof P.solEfforts !== "object" || Array.isArray(P.solEfforts) || !Array.isArray(P.solEfforts.list)) P.solEfforts = { date: null, list: [] }; if (!P.normalContacts || typeof P.normalContacts !== "object" || Array.isArray(P.normalContacts) || typeof P.normalContacts.count !== "number") P.normalContacts = { date: null, count: 0 }; if (!P.energie || typeof P.energie !== "object" || Array.isArray(P.energie)) P.energie = { date: null, niveau: null }; P.aparteDay = normAparteDay(P.aparteDay); return; } } catch (e) {}
  P = defaultPlayer(); save();
}
const residentById = id => MJ.residents.find(r => r.id === id);
/* ── DÉPART / PLAFOND DE 5 RÉSIDENTS PAR TYPE (2026-12-03, refonte
   « Départ + lettres » du joueur, qui REMPLACE l'ancien design
   « Réserve » du même jour) ─────────────────────────────────────
   Règle : 5 Pokémon par type (champ `axis` de la fiche) en statut
   « resident » simultanés ; à l'arrivée d'un 6ᵉ, le JOUEUR choisit
   lequel des 6 QUITTE le village — jamais de bascule automatique.
   Le guetteur pose alors `pendingReserveChoice` dans
   game_state.data (nom de champ conservé : le guetteur en vigueur
   le connaît) ; l'appli le NORMALISE ici (objet valide ou null) et
   l'affiche sur l'accueil (voir renderDepartChoiceCard).
   Le partant passe en statut « parti » (fiche MJ) : il reste au
   Registre à vie (trace permanente), ne compte plus dans le
   plafond, n'est PLUS assignable aux missions ni choisissable en
   aparté, et ses lettres arrivent à la boîte aux lettres de
   l'accueil. Choix de schéma : la valeur technique a été renommée
   proprement « reserve » → « parti » partout, car aucun départ
   n'avait encore eu lieu en production (aucun statut « reserve »
   réel persisté en base). */
function normPendingReserveChoice(v, residents) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  if (typeof v.axis !== "string" || !v.axis) return null;
  if (typeof v.arrivedId !== "string" || !v.arrivedId) return null;
  if (!Array.isArray(v.candidateIds) || v.candidateIds.length < 2) return null;
  const ids = [...new Set(v.candidateIds.filter(x => typeof x === "string" && x))];
  if (ids.length < 2 || !ids.includes(v.arrivedId)) return null;
  if (Array.isArray(residents) && residents.length && !ids.every(id => residents.some(r => r && r.id === id))) return null;
  return { axis: v.axis, arrivedId: v.arrivedId, candidateIds: ids, createdAt: typeof v.createdAt === "string" ? v.createdAt : null };
}
function normReserveChoiceSent(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  if (typeof v.axis !== "string" || !v.axis || typeof v.residentId !== "string" || !v.residentId) return null;
  return { axis: v.axis, residentId: v.residentId, at: typeof v.at === "string" ? v.at : null };
}
const axisLabelOf = axis => (MJ && MJ.gauges && MJ.gauges[axis] && MJ.gauges[axis].label) || axis;
/* Frontière de journée de jeu : 04:00 JST (règle du joueur, 2026-12-01).
   La « date de jeu » d'un instant = la date civile de Tokyo MOINS
   4 heures : le 1er déc. à 01:30 JST appartient encore à la journée
   du 30 nov. ; à 04:30, à celle du 1er déc.
   FUSEAU FORCÉ ASIA/TOKYO (lot C1, 2026-12-02) : TOUTES les dates de
   jeu sont calculées en heure de Tokyo via Intl.DateTimeFormat,
   QUEL QUE SOIT le fuseau du téléphone (le joueur voyagera — ex. La
   Réunion, UTC+4 — et l'appli doit rester d'accord avec le guetteur,
   qui raisonne en JST). Helper unique : gameDateOf() ci-dessous, dont
   dérivent todayStr(), le tirage du costume et des phrases d'Okuba
   (graines sur todayStr), l'examen du jour, le provisoire, les stamps.
   Les horodatages absolus (missions : endsAt, minuteurs) restent en
   temps réel et ne changent pas ; seuls les calculs de DATE DE JEU
   et les dates affichées liées à la journée sont forcés à Tokyo. */
const TOKYO_DATE_FMT = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" });
const TOKYO_HOUR_FMT = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tokyo", hour: "2-digit", hourCycle: "h23" });
const gameDateOf = ms => TOKYO_DATE_FMT.format(new Date(ms - 4 * 3600 * 1000)); // date civile de Tokyo de l'instant décalé de −4 h (frontière 04:00)
const todayStr = () => gameDateOf(Date.now());
const prevGameDateStr = () => gameDateOf(Date.now() - 86400 * 1000); // journée de jeu précédente
const tokyoHourNow = () => Number(TOKYO_HOUR_FMT.format(new Date())); // heure civile de Tokyo (0–23), pour l'ambiance jour/nuit du village
const frDateTokyo = ts => new Date(ts).toLocaleDateString("fr-FR", { timeZone: "Asia/Tokyo" }); // date affichée, toujours en heure de Tokyo

/* ── Supabase : boucle MJ bidirectionnelle ────────────────────────
   Lecture MJ : loadMJState() (plus bas, au démarrage) lit la base
   quand elle est joignable, sinon state.json.
   Écritures joueur : logInput() journalise chaque pointage dans
   player_inputs ; pushPlayerState() pousse l'état joueur dans
   player_state (upsert id='joueur').
   Corrections MJ : syncPlayerFromMJ() adopte au démarrage l'état de
   player_state si son `mjRevision` dépasse la révision locale (le MJ
   incrémente pour appliquer un jugement par procuration).
   DURCISSEMENT (incident du 2026-12-01) : un client « frais »
   (localStorage vide — onglet navigateur au lieu de l'appli
   installée) a écrasé l'état réel en base avec son état par défaut,
   poussé avant que l'adoption n'arrive. Désormais : (1) aucune
   pousse player_state tant que la récupération initiale n'est pas
   terminée (sbBootSyncDone) ; (2) un état local _fresh adopte l'état
   de la base dès qu'il existe (mjRevision >=) ; (3) jamais de pousse
   sous la plus haute révision lue en base pendant la session
   (sbSessionRev).
   Tout échec réseau est silencieux :
   l'état local fait foi, les saisies en attente vivent dans une file
   (localStorage) retentée à chaque save() et à chaque ouverture. */
const SB_CFG = window.APP_CONFIG || {};
const SB_ON = SB_CFG.STATE_SOURCE === "supabase" && !!SB_CFG.SUPABASE_URL && !!SB_CFG.SUPABASE_ANON_KEY;
const SBQ_KEY = "bourgPointage.sbQueue.v1";
let sbQueue = [];
try { sbQueue = JSON.parse(localStorage.getItem(SBQ_KEY) || "[]"); if (!Array.isArray(sbQueue)) sbQueue = []; } catch (e) { sbQueue = []; }
let sbSyncTimer = null;
let sbBootSyncDone = false; // récupération initiale de l'état en base terminée (avant : aucune pousse player_state)
let sbSessionRev = -1;      // plus haute mjRevision lue en base pendant la session (plancher de pousse)

function sbHeaders(extra) {
  return Object.assign({
    apikey: SB_CFG.SUPABASE_ANON_KEY,
    Authorization: "Bearer " + SB_CFG.SUPABASE_ANON_KEY,
    "Content-Type": "application/json"
  }, extra || {});
}
async function sbFetch(path, opts = {}, timeoutMs = 6000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(SB_CFG.SUPABASE_URL + "/rest/v1/" + path,
      Object.assign({}, opts, { signal: ctl.signal, headers: sbHeaders(opts.headers) }));
    if (!res.ok) throw new Error("Supabase HTTP " + res.status);
    return res;
  } finally { clearTimeout(t); }
}
function sbPersistQueue() { try { localStorage.setItem(SBQ_KEY, JSON.stringify(sbQueue)); } catch (e) {} }
function logInput(kind, data) {
  stampFX(kind);
  if (!SB_ON) return;
  sbQueue.push({ kind, data: Object.assign({}, data, { at: new Date().toISOString() }) });
  sbPersistQueue();
  flushSbQueue();
}
/* ── TAMPON ANIMÉ « POINTÉ » (immersion, choix du joueur 2026-12-04 :
   idées 1/4/8, SANS son) — à chaque pointage journalisé, un tampon
   rouge s'écrase sur la carte concernée avec un léger tremblement.
   Purement visuel : aucune donnée, aucun libellé ne change. ── */
const STAMP_CARDS = { repas: "card-plante", ticket_repas: "card-plante", boisson: "card-eau", effort: "card-combat", etude: "card-psy", marche: "card-electrik", sommeil: "card-spectre", effort_sol: "card-sol", contact: "card-normal" };
function stampFX(kind) {
  const id = STAMP_CARDS[kind]; if (!id) return;
  const card = document.getElementById(id);
  if (!card || card.offsetParent === null) return;
  const old = card.querySelector(".stamp-fx"); if (old) old.remove();
  const el = document.createElement("div");
  el.className = "stamp-fx"; el.textContent = "POINTÉ"; el.setAttribute("aria-hidden", "true");
  card.appendChild(el);
  card.classList.remove("stamp-shake"); void card.offsetWidth; card.classList.add("stamp-shake");
  setTimeout(() => { el.remove(); card.classList.remove("stamp-shake"); }, 1600);
}
let sbFlushing = false;
async function flushSbQueue() {
  // Garde anti-réentrance (2026-12-01) : sans elle, le flush immédiat de
  // logInput et le flush débouncé de scheduleSbSync peuvent tourner en
  // parallèle et POSTer DEUX fois le même item (constaté sur
  // l'examen_bibliotheque : 2 lignes pour un seul passage). La boucle
  // en cours ramasse les items ajoutés pendant son exécution.
  if (!SB_ON || sbFlushing) return;
  sbFlushing = true;
  try {
    while (sbQueue.length) {
      const item = sbQueue[0];
      try {
        await sbFetch("player_inputs", { method: "POST", headers: { Prefer: "return=minimal" },
          body: JSON.stringify({ kind: item.kind, data: item.data }) });
        sbQueue.shift(); sbPersistQueue();
      } catch (e) { return; } // réseau ou base injoignable : on retentera plus tard
    }
  } finally { sbFlushing = false; }
}
async function pushPlayerState() {
  if (!SB_ON || !P) return;
  if (!sbBootSyncDone) return; // règle 1 : la récupération initiale prime — sinon un client frais écrase la base avec son état par défaut
  const rev = typeof P.mjRevision === "number" ? P.mjRevision : 0;
  if (rev < sbSessionRev) return; // règle 3 : jamais de pousse sous la révision connue de la base
  /* Couche B (2027-01-02, régression du matin même) : le plancher de
     session ne suffit pas — une session ouverte la veille peut pousser
     sa copie (549) par-dessus les écritures MJ de la nuit (552) sans
     avoir relu la base entre-temps. Avant d'écrire, on relit donc la
     révision RÉELLE de la base : si elle dépasse la révision locale,
     on adopte d'abord (syncPlayerFromMJ et ses filets d'union
     préservent les champs du joueur) et on repousse la pousse sur
     l'état fusionné via scheduleSbSync. Relecture impossible (hors
     ligne, base injoignable) : on garde l'ancien comportement, le
     plancher de session fait foi — le joueur n'est jamais bloqué. */
  try {
    const res = await sbFetch("player_state?id=eq.joueur&select=data");
    const rows = await res.json();
    if (rows.length && rows[0].data) {
      const remoteRev = typeof rows[0].data.mjRevision === "number" ? rows[0].data.mjRevision : 0;
      if (remoteRev > sbSessionRev) sbSessionRev = remoteRev;
      if (remoteRev > rev) {
        await syncPlayerFromMJ();
        scheduleSbSync();
        return;
      }
    }
  } catch (e) { /* base injoignable : pousse sous plancher de session, comme avant */ }
  try {
    await sbFetch("player_state", { method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ id: "joueur", data: P, updated_at: new Date().toISOString() }) });
    if (rev > sbSessionRev) sbSessionRev = rev;
    if (P._fresh) { delete P._fresh; try { localStorage.setItem(LS_KEY, JSON.stringify(P)); } catch (e) {} }
  } catch (e) { /* l'état local fait foi */ }
}
function scheduleSbSync() {
  if (!SB_ON) return;
  clearTimeout(sbSyncTimer);
  sbSyncTimer = setTimeout(() => { flushSbQueue(); pushPlayerState(); }, 600);
}
/* Fusion par date de deux journaux quotidiens ({d, ...}) : l'entrée
   DISTANTE fait foi à date égale, les dates purement locales sont
   conservées, le résultat est trié par date croissante. Sert aux
   champs écrits par le MJ et seulement lus par l'appli (history,
   weightLog de l'écran « Ma progression ») : un instantané MJ un peu
   ancien ne doit pas effacer des jours déjà adoptés localement. */
function mergeDailyEntries(localArr, remoteArr) {
  const byDate = new Map();
  for (const e of localArr || []) if (e && e.d) byDate.set(e.d, e);
  for (const e of remoteArr || []) if (e && e.d) byDate.set(e.d, e); // distant fait foi
  return [...byDate.values()].sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
}
/* Sens MJ → joueur : le MJ peut corriger l'état du joueur directement
   dans la base — c'est le cas des jugements par procuration (pointages
   faits en discussion : photo de repas envoyée au MJ, étude JLPT avec
   l'assistant), qui n'ont jamais transité par l'appli. Pour appliquer
   une correction, le MJ écrit l'état corrigé dans player_state en
   INCRÉMENTANT `mjRevision`. Au démarrage, si la révision de la base
   est STRICTEMENT supérieure à la révision locale, l'état de la base
   est adopté tel quel (et persisté en local) ; dans tous les autres
   cas — base injoignable, pas de ligne, révision égale ou inférieure —
   l'état local fait foi, exactement comme avant.
   EXCEPTION (durcissement, incident du 2026-12-01) : un état local
   « frais » (_fresh : créé par défaut dans un contexte sans
   localStorage, jamais synchronisé) adopte l'état de la base dès
   qu'il existe (révision >=) — et aucune pousse n'a lieu avant la
   fin de cette récupération (voir pushPlayerState). */
async function syncPlayerFromMJ() {
  if (!SB_ON || !P) { sbBootSyncDone = true; return; }
  try {
    const res = await sbFetch("player_state?id=eq.joueur&select=data");
    const rows = await res.json();
    playerOnline = true; noteSyncOk(); // la lecture en ligne a réussi, même sans adoption
    if (!rows.length || !rows[0].data) return;
    const remote = rows[0].data;
    const remoteRev = typeof remote.mjRevision === "number" ? remote.mjRevision : 0;
    const localRev = typeof P.mjRevision === "number" ? P.mjRevision : 0;
    if (remoteRev > sbSessionRev) sbSessionRev = remoteRev;
    /* Adoption : révision distante strictement supérieure — OU état
       local « frais » (créé par défaut, jamais synchronisé) avec une
       révision distante au moins égale : un client neuf ne doit
       jamais imposer son état vierge à la base (incident 2026-12-01). */
    if (!(remoteRev > localRev || (P._fresh && remoteRev >= localRev))) return;
    const prevPending = Array.isArray(P.pendingApartes) ? P.pendingApartes : [];
    const prevReady = Array.isArray(P.readyApartes) ? P.readyApartes : [];
    const prevFeteRequest = (P && P.feteRequest && typeof P.feteRequest === "object") ? P.feteRequest : null;
    const prevChantierChoice = (P && P.chantierChoice && typeof P.chantierChoice === "object") ? P.chantierChoice : null;
    const prevChantiersRetires = normChantiersRetires(P && P.chantiersRetires);
    const prevReserveChoiceSent = normReserveChoiceSent(P && P.reserveChoiceSent);
    const prevReadyFetes = Array.isArray(P && P.readyFetes) ? P.readyFetes : [];
    const prevReadyVisites = Array.isArray(P && P.readyVisites) ? P.readyVisites : [];
    const prevReadyDepartures = Array.isArray(P && P.readyDepartures) ? P.readyDepartures : [];
    const prevReadyArrivals = Array.isArray(P && P.readyArrivals) ? P.readyArrivals : [];
    const prevReadyBranchChoices = Array.isArray(P && P.readyBranchChoices) ? P.readyBranchChoices : [];
    const prevReadyBilans = Array.isArray(P && P.readyBilans) ? P.readyBilans : [];
    const prevReadyScenes = Array.isArray(P && P.readyScenes) ? P.readyScenes : [];
    const prevDepartAnnounced = (P && P.departAnnounced && typeof P.departAnnounced === "object") ? P.departAnnounced : null;
    const prevMailboxLetters = Array.isArray(P && P.mailboxLetters) ? P.mailboxLetters : [];
    const prevFeteVouchers = Array.isArray(P && P.feteVouchers) ? P.feteVouchers : [];
    const prevExamResults = Array.isArray(P.examResults) ? P.examResults : [];
    const prevHistory = Array.isArray(P.history) ? P.history : [];
    const prevWeightLog = Array.isArray(P.weightLog) ? P.weightLog : [];
    const prevCelebrated = Array.isArray(P.celebratedMissions) ? P.celebratedMissions : [];
    const prevClaimed = Array.isArray(P.claimedMissions) ? P.claimedMissions : [];
    const prevStorySeen = Array.isArray(P && P.missionStorySeen) ? P.missionStorySeen : [];
    const prevEventSeen = (P && P.eventSeen && typeof P.eventSeen === "object" && !Array.isArray(P.eventSeen)) ? P.eventSeen : null;
    const prevQuiz = (P && P.quiz && typeof P.quiz === "object") ? P.quiz : { nextAt: null };
    const prevShopSelection = (P && Array.isArray(P.shopSelection) && P.shopSelection.length) ? P.shopSelection : null;
    const prevAparteDay = normAparteDay(P && P.aparteDay);
    const prevConsumed = Array.isArray(P && P.quizConsumed) ? P.quizConsumed : [];
    const prevReturns = Array.isArray(P && P.returnScenes) ? P.returnScenes : [];
    const prevGalleryDeleted = Array.isArray(P && P.galleryDeleted) ? P.galleryDeleted : [];
    const prevGymDate = P.lastGymDate || null;
    const prevGymStart = P.gymCountdownStart || null;
    const prevDayResultsSeen = P.dayResultsSeen || null;
    const prevCards = (P && P.cards && typeof P.cards === "object") ? P.cards : { owned: [], totalDrawn: 0 };
    const prevCardStats = (P && P.cardStats && typeof P.cardStats === "object" && !Array.isArray(P.cardStats)) ? P.cardStats : {};
    const prevTickets = (P && Array.isArray(P.tickets)) ? P.tickets : [];
    const prevMeals = (P && Array.isArray(P.meals)) ? P.meals : [];
    const prevMealsDeleted = (P && Array.isArray(P.mealsDeleted)) ? P.mealsDeleted : [];
    const prevFetesDeleted = (P && Array.isArray(P.fetesDeleted)) ? P.fetesDeleted : [];
    const prevTrophies = (P && P.trophies && typeof P.trophies === "object" && !Array.isArray(P.trophies)) ? P.trophies : { sets: {} };
    const prevCurrentSet = (P && typeof P.currentSet === "number" && Number.isFinite(P.currentSet) && P.currentSet >= 1) ? P.currentSet : 1;
    const prevPauseMode = (P && P.pauseMode && typeof P.pauseMode === "object" && !Array.isArray(P.pauseMode)) ? P.pauseMode : null;
    const prevPoidsCible = normPoidsCible(P && P.poidsCibleKg);
    const prevPoidsCibleAt = (P && typeof P.poidsCibleKgAt === "string" && P.poidsCibleKgAt) ? P.poidsCibleKgAt : null;
    const prevDojoMode = normDojoProteinesMode(P && P.dojoProteinesMode);
    const prevDojoModePresent = !!(P && (P.dojoProteinesMode === "perte" || P.dojoProteinesMode === "masse"));
    const prevFreeBoosters = (P && typeof P.freeBoosters === "number") ? P.freeBoosters : 0;
    const prevFreeAparte25 = (P && typeof P.freeAparte25 === "number") ? P.freeAparte25 : 0;
    const prevTrophyRecoveries = (P && typeof P.trophyRecoveries === "number") ? P.trophyRecoveries : 0;
    const prevBaies = (P && typeof P.baies === "number") ? P.baies : null;
    const prevStamps = (P && P.stamps) || {};
    const prevSolEfforts = (P && P.solEfforts && typeof P.solEfforts === "object" && !Array.isArray(P.solEfforts)) ? P.solEfforts : { date: null, list: [] };
    const prevNormalContacts = (P && P.normalContacts && typeof P.normalContacts === "object" && !Array.isArray(P.normalContacts)) ? P.normalContacts : { date: null, count: 0 };
    const prevEnergie = (P && P.energie && typeof P.energie === "object" && !Array.isArray(P.energie)) ? P.energie : { date: null, niveau: null };
    P = remote;
    if (!P.stamps) P.stamps = {};
    if (typeof P.mjRevision !== "number") P.mjRevision = remoteRev;
    if (!Array.isArray(P.pendingApartes)) P.pendingApartes = [];
    if (!Array.isArray(P.readyApartes)) P.readyApartes = [];
    if (!Array.isArray(P.filsActifs)) P.filsActifs = [];
    if (!("feteRequest" in P)) P.feteRequest = null; if (!("chantierChoice" in P)) P.chantierChoice = null; if (!("reserveChoiceSent" in P)) P.reserveChoiceSent = null;
    P.chantiersRetires = normChantiersRetires(P.chantiersRetires);
    if (!Array.isArray(P.readyFetes)) P.readyFetes = [];
    if (!Array.isArray(P.readyVisites)) P.readyVisites = [];
    if (!Array.isArray(P.readyDepartures)) P.readyDepartures = [];
    if (!Array.isArray(P.readyArrivals)) P.readyArrivals = [];
    if (!Array.isArray(P.readyBranchChoices)) P.readyBranchChoices = [];
    if (!Array.isArray(P.readyBilans)) P.readyBilans = []; if (!Array.isArray(P.readyScenes)) P.readyScenes = [];
    if (!Array.isArray(P.mailboxLetters)) P.mailboxLetters = [];
    if (!Array.isArray(P.feteVouchers)) P.feteVouchers = [];
    if (!("event" in P)) P.event = null;
    if (!Array.isArray(P.eventScenes)) P.eventScenes = [];
    if (!P.eventFinale || typeof P.eventFinale !== "object" || Array.isArray(P.eventFinale)) P.eventFinale = {};
    P.eventSeen = normEventSeen(P.eventSeen);
    if (!("costumeLines" in P)) P.costumeLines = null;
    if (!("okubaCostume" in P)) P.okubaCostume = null;
    if (!("exam" in P)) P.exam = null;
    if (!Array.isArray(P.examResults)) P.examResults = [];
    if (!Array.isArray(P.history)) P.history = [];
    if (!Array.isArray(P.weightLog)) P.weightLog = [];
    if (!Array.isArray(P.celebratedMissions)) P.celebratedMissions = [];
    if (!Array.isArray(P.claimedMissions)) P.claimedMissions = [];
    if (!P.missionStories || typeof P.missionStories !== "object" || Array.isArray(P.missionStories)) P.missionStories = {};
    if (!Array.isArray(P.missionStorySeen)) P.missionStorySeen = [];
    if (!P.quiz || typeof P.quiz !== "object") P.quiz = { nextAt: null };
    P.quiz = { nextAt: P.quiz.nextAt || null }; // RÉSERVE SUPPRIMÉE (2026-12-05) : une ancienne réserve portée par l'état adopté est abandonnée ici (voir le filet « quiz d'Okuba » plus bas)
    if (!Array.isArray(P.shopSelection)) P.shopSelection = [];
    P.aparteDay = normAparteDay(P.aparteDay);
    if (!P.cards || typeof P.cards !== "object") P.cards = { owned: [], totalDrawn: 0 };
    if (!Array.isArray(P.cards.owned)) P.cards.owned = [];
    if (typeof P.cards.totalDrawn !== "number") P.cards.totalDrawn = P.cards.owned.length;
    if (!P.cardStats || typeof P.cardStats !== "object" || Array.isArray(P.cardStats)) P.cardStats = {};
    P.trophies = normTrophies(P.trophies);
    // pauseMode : null si l'état adopté ne le porte PAS (le filet
    // « mode pause » plus bas fera alors foi de l'état local).
    P.pauseMode = (P.pauseMode && typeof P.pauseMode === "object" && !Array.isArray(P.pauseMode)) ? normPauseMode(P.pauseMode) : null;
    /* Poids cible (2026-12-06) : normalisation des deux champs,
       puis filet ci-dessous (après les filets historiques). */
    P.poidsCibleKg = normPoidsCible(P.poidsCibleKg);
    if (typeof P.poidsCibleKgAt !== "string" || !P.poidsCibleKgAt) P.poidsCibleKgAt = null;
    /* Mode protéines du Dojo (2026-12-06) : si l'état adopté porte
       un mode valide, il fait foi (c'est l'écho des pousses de
       l'appli) ; s'il ne le porte pas (instantané antérieur à la
       fonction), le mode local fait foi — même patron que le
       filet « mode pause ». */
    P.dojoProteinesMode = (P.dojoProteinesMode === "perte" || P.dojoProteinesMode === "masse") ? P.dojoProteinesMode : prevDojoMode;
    if (typeof P.currentSet !== "number" || !Number.isFinite(P.currentSet) || P.currentSet < 1) P.currentSet = 1;
    if (typeof P.freeBoosters !== "number") P.freeBoosters = 0;
    if (typeof P.freeAparte25 !== "number") P.freeAparte25 = 0;
    if (typeof P.trophyRecoveries !== "number") P.trophyRecoveries = 0;
    if (!Array.isArray(P.tickets)) P.tickets = [];
    if (!Array.isArray(P.meals)) P.meals = [];
    if (!Array.isArray(P.mealsDeleted)) P.mealsDeleted = [];
    if (!P.solEfforts || typeof P.solEfforts !== "object" || Array.isArray(P.solEfforts) || !Array.isArray(P.solEfforts.list)) P.solEfforts = { date: null, list: [] };
    if (!P.normalContacts || typeof P.normalContacts !== "object" || Array.isArray(P.normalContacts) || typeof P.normalContacts.count !== "number") P.normalContacts = { date: null, count: 0 };
    if (!P.energie || typeof P.energie !== "object" || Array.isArray(P.energie)) P.energie = { date: null, niveau: null };
    /* Filet « Baies » (2026-12-02) : si l'état adopté ne porte pas
       encore le champ (instantané antérieur à la ressource), le solde
       local fait foi ; si aucun des deux ne le porte, le cadeau de
       lancement (40) s'applique — une seule fois, car dès lors le
       champ existe et voyage avec l'état. Quand l'état adopté porte
       le champ, il fait foi (crédits d'étude du MJ inclus). */
    if (typeof P.baies !== "number") P.baies = (prevBaies !== null ? prevBaies : 40);
    if (!Array.isArray(P.quizPool)) P.quizPool = [];
    if (!Array.isArray(P.quizConsumed)) P.quizConsumed = [];
    if (!Array.isArray(P.returnScenes)) P.returnScenes = [];
    if (!Array.isArray(P.gallery)) P.gallery = [];
    if (!Array.isArray(P.galleryDeleted)) P.galleryDeleted = [];
    if (!Array.isArray(P.pokedexSeen)) P.pokedexSeen = [];
    if (!("gymCountdownStart" in P)) P.gymCountdownStart = null;
    if (!("lastGymDate" in P)) P.lastGymDate = null;
    if (!("dayResultsSeen" in P)) P.dayResultsSeen = null;
    /* Filet « compte à rebours de la salle » (2026-12-01) : les
       ancres du prix de la séance (lastGymDate, gymCountdownStart)
       sont des champs propres au joueur — l'ancre la plus RÉCENTE
       gagne, pour qu'une adoption basée sur un instantané MJ ancien
       ne puisse jamais restaurer un prix plus élevé que celui que
       donne l'historique local. (Les dates « YYYY-MM-DD » se
       comparent lexicographiquement = chronologiquement.) */
    const ancreRecente = (a, b) => (a && b ? (a > b ? a : b) : (a || b || null));
    P.lastGymDate = ancreRecente(prevGymDate, P.lastGymDate);
    P.gymCountdownStart = ancreRecente(prevGymStart, P.gymCountdownStart);
    /* Filet « Résultats d'hier vus » (2026-12-02) : dayResultsSeen
       est un champ propre au joueur (le MJ ne l'écrit jamais) — la
       date la plus récente gagne, pour qu'un résultat déjà marqué
       « Vu » ne réapparaisse jamais après une adoption basée sur un
       instantané antérieur au marquage. */
    P.dayResultsSeen = ancreRecente(prevDayResultsSeen, P.dayResultsSeen);
    /* Filet « progression » : history et weightLog sont écrits par le
       MJ ; fusion par date (distant fait foi, dates locales gardées)
       pour qu'un instantané MJ ancien n'efface pas de jours adoptés. */
    P.history = mergeDailyEntries(prevHistory, P.history);
    P.weightLog = mergeDailyEntries(prevWeightLog, P.weightLog);
    /* Filet « célébrations » : champ propre au joueur (le MJ ne
       l'écrit jamais) — union des ids, pour qu'une mission déjà
       célébrée ne soit jamais re-célébrée après une adoption. */
    P.celebratedMissions = [...new Set([...P.celebratedMissions, ...prevCelebrated])];
    /* Filet « pop-ups d'histoire vues » (2026-12-02) : miroir du
       filet célébrations — P.missionStorySeen est un champ propre
       au joueur (le MJ ne l'écrit jamais) ; son union fait foi face
       à un instantané MJ antérieur à l'affichage d'une pop-up, pour
       qu'une histoire déjà montrée ne réapparaisse jamais en pop-up
       après une adoption. (P.missionStories, champ MJ, suit lui
       l'état adopté tel quel : lecture seule côté appli.) */
    P.missionStorySeen = [...new Set([...P.missionStorySeen, ...prevStorySeen])];
    /* Filet « scènes d'événement vues » (2026-12-02) : P.eventSeen
       est un champ propre au joueur — le MJ le pré-sème (intro d'ev1
       déjà lue par le joueur avant l'arrivée du système) mais ne
       retire jamais un « vu ». UNION des drapeaux des deux côtés :
       un « vu » posé localement ou porté par l'état adopté fait foi,
       pour qu'une scène d'événement déjà assistée ne soit jamais
       réimposée après une adoption basée sur un instantané plus
       ancien que la lecture. (P.eventFinale, champ MJ, suit lui
       l'état adopté tel quel : lecture seule côté appli.) */
    P.eventSeen = mergeEventSeen(prevEventSeen, P.eventSeen);
    /* Filet « récompenses récupérées » (audit d'équilibrage,
       2026-12-01) : miroir du filet célébrations — P.claimedMissions
       est un champ propre au joueur (le MJ ne l'écrit jamais) ; son
       union fait foi face à un instantané MJ antérieur à une
       récupération : pour chaque id récupéré, recapPending est
       forcé à false et colisDone à true sur l'état adopté, donc ni
       la récompense ni le bonus de colis de complétion ne peuvent
       être réclamés une seconde fois après une adoption périmée. */
    P.claimedMissions = [...new Set([...P.claimedMissions, ...prevClaimed])];
    if (P.missions) for (const mid of P.claimedMissions) {
      const mst = P.missions[mid];
      if (mst) { mst.recapPending = false; mst.colisDone = true; }
    }
    /* Filet « collection de cartes » (2026-12-02) : P.cards est un
       champ propre au joueur (le MJ ne l'écrit jamais) — union des
       ids possédés et maximum des compteurs, pour qu'une adoption
       basée sur un instantané MJ antérieur à un tirage ne fasse
       jamais perdre une carte payée et tirée. */
    P.cards.owned = [...new Set([...P.cards.owned, ...(Array.isArray(prevCards.owned) ? prevCards.owned : [])])];
    P.cards.totalDrawn = Math.max(P.cards.totalDrawn || 0, prevCards.totalDrawn || 0, P.cards.owned.length);
    /* Filet « maîtrise des cartes » (2026-12-02) : P.cardStats est un
       champ propre au joueur (le MJ ne l'écrit jamais) — fusion PAR
       CARTE : pour chaque id présent d'un côté ou de l'autre, on garde
       l'entrée la plus avancée (le plus grand `seen`), pour qu'une
       adoption basée sur un instantané antérieur ne fasse jamais
       reculer une maîtrise gagnée entre-temps. */
    {
      const mergedStats = {};
      const statSeen = s => (s && typeof s.seen === "number" ? s.seen : -1);
      for (const src of [P.cardStats, prevCardStats]) {
        for (const [cid, s] of Object.entries(src || {})) {
          if (!s || typeof s !== "object") continue;
          if (!(cid in mergedStats) || statSeen(s) >= statSeen(mergedStats[cid])) mergedStats[cid] = s;
        }
      }
      P.cardStats = mergedStats;
    }
    /* Filet « trophées et crédits offerts » (2026-12-02) : champs
       propres au joueur (le MJ ne les écrit jamais). Trophées :
       UNION des déblocages des deux côtés — pour un id présent des
       deux côtés, la date la plus ANCIENNE gagne (c'est la date du
       vrai déblocage) ; un trophée débloqué ne se reperd jamais et
       sa récompense, créditée au déblocage par checkTrophies, ne
       peut pas être recréditée (le déblocage fait foi, pas le
       solde). Crédits offerts (freeAparte25) et compteur de
       récupérations : le MAXIMUM gagne, comme les compteurs de la
       collection — une adoption basée sur un instantané antérieur
       à un gain ne fait jamais reculer un crédit ni le compteur.
       EXCEPTION freeBoosters depuis le 2026-12-29 (règle du
       joueur) : plafond global 1 et valeur adoptée faisant foi —
       voir le bloc d'application ci-dessous. */
    {
      /* Trophées PAR SET (passage de set, 2026-12-02) : les deux
         côtés sont d'abord normalisés par normTrophies (l'ancien
         format plat { unlocked } migre sous le set 1), puis UNION
         des déblocages SET PAR SET — pour un id présent des deux
         côtés, la date la plus ANCIENNE gagne. */
      const prevN = normTrophies(prevTrophies);
      const newN = normTrophies(P.trophies);
      const mergedSets = {};
      for (const src of [prevN, newN]) {
        for (const [sk, sv] of Object.entries(src.sets || {})) {
          const dst = mergedSets[sk] || (mergedSets[sk] = { unlocked: {} });
          for (const [tid, d] of Object.entries((sv && sv.unlocked) || {})) {
            if (!(tid in dst.unlocked) || String(d || "") < String(dst.unlocked[tid] || "")) dst.unlocked[tid] = d;
          }
        }
      }
      P.trophies = { sets: mergedSets };
      /* EXCEPTION freeBoosters (règle du joueur, 2026-12-29) : les
         boosters offerts sont NON CUMULABLES — plafond global de 1,
         tous types confondus — et la valeur ADOPTÉE (base) fait foi,
         PAS le maximum. L'ancien filet « le maximum gagne » a
         ressuscité un crédit fantôme déjà consommé (décembre 2026 :
         6 boosters « offert » consommés pour 3 gagnés) : un gain
         légitime est toujours écrit en base (trophée : poussé par
         l'appli ; visite : crédité par le MJ), donc l'adoption peut
         faire foi sans perdre de crédit réel. Plafond appliqué ici
         aussi : jamais plus de 1, même si la base en portait plus. */
      P.freeBoosters = Math.min(1, Math.max(0, (typeof P.freeBoosters === "number" ? P.freeBoosters : 0)));
      P.freeAparte25 = Math.max(P.freeAparte25 || 0, prevFreeAparte25 || 0);
      P.trophyRecoveries = Math.max(P.trophyRecoveries || 0, prevTrophyRecoveries || 0);
    }
    /* Filet « pointeur de set » (passage de set, 2026-12-02) :
       P.currentSet est écrit par le MJ à l'activation d'un nouveau
       set ; le MAXIMUM gagne — une adoption basée sur un instantané
       antérieur à l'activation ne ramène jamais la boutique sur
       l'ancien set. */
    P.currentSet = Math.max(prevCurrentSet, P.currentSet);
    /* Filet « mode pause » (2026-12-02) : champ propre au joueur —
       si l'état adopté ne le porte pas encore (instantané antérieur
       à la fonction), l'état local fait foi ; sinon l'état adopté
       (qui est l'écho des pousses de l'appli) fait foi. */
    if (!P.pauseMode) P.pauseMode = normPauseMode(prevPauseMode);
    /* Filet « poids cible » (2026-12-06) : poidsCibleKg est posé
       par le MJ en base (valeur initiale) MAIS modifiable par le
       joueur dans l'appli — chaque modification faite dans l'appli
       est horodatée (poidsCibleKgAt) et poussée aussitôt par le
       chemin de sauvegarde normal. À l'adoption : si le joueur a
       modifié sa cible localement (horodatage présent) et que
       l'état distant ne porte PAS d'horodatage plus récent (état
       MJ écrit depuis une lecture antérieure à la modification,
       ou valeur initiale posée sans horodatage), la modification
       locale gagne — elle sera ré-émise à la prochaine sauvegarde.
       Si les deux côtés portent un horodatage, le plus récent
       gagne ; sans aucun horodatage, l'état adopté fait foi (c'est
       le cas de la pose initiale par le MJ). */
    if (prevPoidsCibleAt && (!P.poidsCibleKgAt || prevPoidsCibleAt > P.poidsCibleKgAt)) {
      P.poidsCibleKg = prevPoidsCible;
      P.poidsCibleKgAt = prevPoidsCibleAt;
    }
    /* Filet « tickets de caisse » (2026-12-02) : union par id — un
       ticket envoyé localement après le dernier instantané lu par le
       MJ (donc absent de l'état adopté) est conservé avec son statut
       « pending » ; pour les ids partagés, l'entrée DISTANTE fait foi
       (c'est elle que le MJ complète : status + result). Les entrées
       existantes ne sont jamais écrasées par la fusion. */
    {
      const byId = new Map();
      for (const t of P.tickets) if (t && t.id) byId.set(t.id, t);
      for (const t of prevTickets) if (t && t.id && !byId.has(t.id)) byId.set(t.id, t);
      P.tickets = [...byId.values()].sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
    }
    /* Filet « journal des repas » (verrouillage des créneaux,
       2026-12-06) : P.meals est la SOURCE UNIQUE des entrées de
       repas — saisies de l'appli ET pointages par procuration écrits
       par le MJ (mode "procuration"). UNION par id : une entrée
       locale absente de l'état adopté (saisie postérieure au dernier
       instantané lu par le MJ) est conservée ; une entrée de
       procuration portée par l'état adopté rejoint le journal local
       (c'est elle qui alimente l'affichage et le verrouillage du
       créneau) ; pour les ids partagés, l'entrée DISTANTE fait foi
       (les entrées sont immuables hors suppression). Puis les
       TOMBSTONES (P.mealsDeleted, champ propre au joueur, union des
       deux côtés) retirent toute entrée supprimée dans l'appli :
       une suppression ne ressuscite jamais par adoption, et le
       créneau correspondant reste déverrouillé. */
    {
      const byId = new Map();
      for (const m of P.meals) if (m && m.id) byId.set(m.id, m);
      for (const m of prevMeals) if (m && m.id && !byId.has(m.id)) byId.set(m.id, m);
      P.mealsDeleted = [...new Set([...P.mealsDeleted, ...prevMealsDeleted])].slice(-200);
      const delMeals = new Set(P.mealsDeleted);
      P.meals = [...byId.values()].filter(m => !delMeals.has(m.id));
    }
    /* TOMBSTONES des Fêtes (fetesDeleted, UNION des deux côtés) :
       toute adoption retire de readyFetes les ids tombstonés — une
       Fête retirée par le MJ (ancienne version remplacée par une
       refonte) ne ressuscite jamais depuis la copie locale. */
    {
      P.fetesDeleted = [...new Set([...(Array.isArray(P.fetesDeleted) ? P.fetesDeleted : []), ...prevFetesDeleted])].slice(-200);
      const delFetes = new Set(P.fetesDeleted);
      P.readyFetes = (Array.isArray(P.readyFetes) ? P.readyFetes : []).filter(f => !(f && delFetes.has(f.id)));
    }
    /* Filet « quiz d'Okuba » (2026-12-01) : P.quiz est un champ propre
       au joueur — l'adoption ne doit pas rouvrir un quiz déjà joué
       (nextAt : le plus tardif des deux fait foi).
       SANS RÉSERVE (règle du joueur, 2026-12-05) : les anciens champs
       reserve / reserveDeleted — encore présents dans l'état en base
       au moment de la suppression — sont purement ÉCARTÉS des deux
       côtés : l'état adopté ne conserve que nextAt, et la prochaine
       sauvegarde de l'appli les efface de la base. Aucun colis n'est
       plus jamais stocké.
       Le quizPool, lui, est un champ MJ : l'état adopté fait foi,
       SAUF les questions déjà consommées localement (quizConsumed),
       qui ne doivent jamais ressusciter si l'instantané MJ est plus
       ancien que la consommation. Les scènes de retour (returnScenes,
       champ MJ) gardent leurs drapeaux watched locaux par id. */
    const nextAts = [prevQuiz.nextAt, P.quiz.nextAt].filter(Boolean).map(t => Date.parse(t)).filter(n => !isNaN(n));
    P.quiz = { nextAt: nextAts.length ? new Date(Math.max(...nextAts)).toISOString() : null };
    /* Filet « sélection de la boutique » (bassin d'apartés,
       2026-12-02) : P.shopSelection est un champ propre au joueur
       (le MJ ne l'écrit jamais) — la sélection tirée localement
       fait foi face à un instantané MJ qui la porterait absente ou
       plus ancienne ; sa validité (titres encore au bassin,
       personnages encore résidents) est revérifiée à l'affichage
       par ensureShopSelection, qui retire si besoin. */
    if (prevShopSelection) P.shopSelection = prevShopSelection;
    /* Filet « prix progressifs des apartés » (2026-12-03) :
       P.aparteDay est un champ propre au joueur (le MJ ne l'écrit
       jamais) — la date de journée la plus récente gagne ; à date
       égale, le compteur le plus grand gagne, pour qu'un aparté
       payé localement après le dernier instantané lu par le MJ ne
       repasse jamais pour un « premier aparté du jour ». */
    if (prevAparteDay.date && (!P.aparteDay.date || prevAparteDay.date > P.aparteDay.date
      || (prevAparteDay.date === P.aparteDay.date && prevAparteDay.count > P.aparteDay.count))) {
      P.aparteDay = prevAparteDay;
    }
    P.quizConsumed = [...new Set([...prevConsumed, ...P.quizConsumed])].slice(-50);
    if (P.quizConsumed.length) P.quizPool = P.quizPool.filter(q => !P.quizConsumed.includes(quizQuestionKey(q)));
    for (const lr of prevReturns) {
      if (!lr || !lr.watched) continue;
      const rr = P.returnScenes.find(x => x && x.id === lr.id);
      if (rr) rr.watched = true;
    }
    /* Filet « photos supprimées » (lot Galerie, 2026-12-02) :
       P.galleryDeleted est un champ propre au joueur (le MJ ne
       l'écrit jamais) — UNION des tombstones des deux côtés, puis
       toute photo tombstonée est retirée de la galerie adoptée :
       une suppression faite dans l'appli ne peut jamais être
       ressuscitée par une adoption basée sur un instantané MJ
       antérieur à la suppression (la galerie, champ MJ, suit sinon
       l'état adopté tel quel — le guetteur n'y fait qu'AJOUTER des
       entrées, jamais réécrire une entrée existante). */
    P.galleryDeleted = [...new Set([...P.galleryDeleted, ...prevGalleryDeleted])];
    if (P.galleryDeleted.length) {
      const delGal = new Set(P.galleryDeleted);
      P.gallery = P.gallery.filter(ph => !ph || !delGal.has(ph.id));
    }
    preserveTodayStamps(prevStamps, P); // un pointage du jour ne se déverrouille jamais par adoption
    preserveTodayFuture(prevSolEfforts, prevNormalContacts, prevEnergie, P); // PRÉ-CÂBLAGE AXES FUTURS : efforts Sol, contacts et énergie du jour ne se perdent jamais par adoption
    /* Filet « demandes d'aparté » : l'adoption reste intégrale, sauf que
       les demandes locales créées après le dernier état lu par le MJ
       (donc absentes de l'état adopté) sont conservées — à condition
       qu'aucun aparté livré dans l'état adopté ne les satisfasse
       (appariement par requestId/id, sinon par la paire de personnages).
       Symétriquement, un aparté prêt purement local (livraison du stock
       immédiat) absent de l'état adopté est conservé. */
    for (const lp of prevPending) {
      if (P.pendingApartes.some(p => p.id === lp.id)) continue;
      const satisfied = P.readyApartes.some(r => r.requestId === lp.id || r.id === lp.id ||
        (r.firstId && r.secondId && samePair(r.firstId, r.secondId, lp.firstId, lp.secondId)));
      if (!satisfied) P.pendingApartes.push(lp);
    }
    for (const lr of prevReady) {
      const rr = P.readyApartes.find(r => r.id === lr.id);
      if (!rr) P.readyApartes.push(lr);
      /* Choix en pleine scène (2026-12-28) : le choixFait posé par
         l'appli sur l'entrée (branche choisie à la première lecture)
         ne se perd jamais par adoption — même patron que les
         réponses du questionnaire de bilan. */
      else if (lr.choixFait && !rr.choixFait) rr.choixFait = lr.choixFait;
    }
    /* Filet « Fête du village » (2026-12-03) : même esprit que le
       filet des demandes d'aparté. (1) Une Fête livrée purement
       locale (ou marquée watched localement) ne se perd jamais :
       les entrées locales absentes de l'état adopté sont conservées,
       et le drapeau watched local gagne sur les entrées partagées.
       (2) La demande en préparation (feteRequest, champ posé par
       l'appli à l'achat) survit à une adoption basée sur un
       instantané antérieur à l'achat — SAUF si l'état adopté livre
       déjà la Fête correspondante (requestId apparié) : la demande
       est alors soldée, elle disparaît. */
    for (const lf of prevReadyFetes) {
      if (!lf || !lf.id) continue;
      const rf = P.readyFetes.find(f => f && f.id === lf.id);
      if (!rf && !(P.fetesDeleted || []).includes(lf.id)) P.readyFetes.push(lf);
      else if (lf.watched && !rf.watched) rf.watched = true;
    }
    if (prevFeteRequest) {
      const delivered = P.readyFetes.some(f => f && (f.requestId === prevFeteRequest.id || f.id === prevFeteRequest.id));
      if (delivered) { if (P.feteRequest && P.feteRequest.id === prevFeteRequest.id) P.feteRequest = null; }
      else if (!P.feteRequest || P.feteRequest.id !== prevFeteRequest.id) P.feteRequest = prevFeteRequest;
    }
    /* Filet « choix de Grand Chantier » (2026-12-03, refonte des
       chantiers) : le choix d'aspect du joueur (chantierChoice,
       champ posé par l'appli) survit à une adoption basée sur un
       instantané antérieur à son émission — SAUF si le catalogue MJ
       adopté contient déjà un Grand Chantier au tableau (disponible
       ou en cours) : le choix est alors soldé, le champ disparaît.
       Un chantier TERMINÉ resté au catalogue ne solde pas un choix
       nouveau (le joueur peut re-choisir pour les axes restants).
       CORRECTIF (2026-12-17) : le choix est AUSSI soldé quand son
       axe est déjà débloqué (jauge présente dans l'état adopté) —
       cas du choix « Marcher davantage » émis le 2026-12-15 à
       09:36, entre la récupération du chantier-moulin et le
       traitement du déblocage Électrik : sans ce cas, le choix
       restait affiché « en préparation » pour toujours. */
    if (prevChantierChoice) {
      const published = (MJ.missions || []).some(m => m && m.type === "chantier" &&
        ["dispo", "encours"].includes(missionState(m).status));
      const axeDebloque = !!(prevChantierChoice.axis && axisUnlocked(prevChantierChoice.axis));
      if (published || axeDebloque) { if (P.chantierChoice && P.chantierChoice.id === prevChantierChoice.id) P.chantierChoice = null; }
      else if (!P.chantierChoice || P.chantierChoice.id !== prevChantierChoice.id) P.chantierChoice = prevChantierChoice;
    }
    /* Filet « chantiers retirés » (« Pas maintenant », 2026-12-06) :
       P.chantiersRetires est un champ propre au joueur (le MJ ne
       l'écrit jamais) — UNION par id des deux côtés : un retrait
       fait dans l'appli ne peut jamais être perdu par une adoption
       basée sur un instantané MJ antérieur au retrait. Le filtre
       du catalogue est ré-appliqué aussitôt (le chantier retiré
       ne doit pas réapparaître au tableau via cette adoption). */
    {
      const byId = new Map();
      for (const e of P.chantiersRetires) byId.set(e.id, e);
      for (const e of prevChantiersRetires) if (!byId.has(e.id)) byId.set(e.id, e);
      P.chantiersRetires = [...byId.values()];
    }
    appliquerRetraitsChantiers();
    /* Filet « Visites surprise » (2026-12-03) : même esprit que le
       filet Fête — union par id des visites livrées (le watched
       local gagne sur les entrées partagées, les entrées locales
       absentes de l'état adopté sont conservées) et union par id
       des bons de fête gratuite (une entrée partagée n'est jamais
       perdue). */
    for (const lv of prevReadyVisites) {
      if (!lv || !lv.id) continue;
      const rv = P.readyVisites.find(v => v && v.id === lv.id);
      if (!rv) P.readyVisites.push(lv);
      else if (lv.watched && !rv.watched) rv.watched = true;
    }
    /* Filet « Scènes d'échange » (2026-12-03) : union par id des
       scènes de départ livrées — le watched local gagne sur les
       entrées partagées, les entrées locales absentes de l'état
       adopté sont conservées (même patron que readyVisites). */
    for (const ld of prevReadyDepartures) {
      if (!ld || !ld.id) continue;
      const rd = P.readyDepartures.find(d => d && d.id === ld.id);
      if (!rd) P.readyDepartures.push(ld);
      else if (ld.watched && !rd.watched) rd.watched = true;
    }
    /* Filet « Scènes d'introduction » (2026-12-05) : union par id
       des scènes d'arrivée livrées — le watched local gagne, les
       entrées locales absentes de l'état adopté sont conservées
       (même patron que les scènes d'échange). */
    for (const la of prevReadyArrivals) {
      if (!la || !la.id) continue;
      const ra = P.readyArrivals.find(a => a && a.id === la.id);
      if (!ra) P.readyArrivals.push(la);
      else if (la.watched && !ra.watched) ra.watched = true;
    }
    /* Filet « Scènes de choix d'embranchement » (2026-12-29) :
       union par id des scènes livrées — le watched local gagne,
       et le choixFait local (choix d'embranchement déjà fait dans
       l'appli, input branch_choice émis) est recopié sur l'entrée
       adoptée si elle ne l'a pas encore : un choix du joueur ne
       se perd jamais dans une adoption (même patron que le
       choixFait des apartés). */
    for (const lb of prevReadyBranchChoices) {
      if (!lb || !lb.id) continue;
      const rb = P.readyBranchChoices.find(b => b && b.id === lb.id);
      if (!rb) P.readyBranchChoices.push(lb);
      else {
        if (lb.watched && !rb.watched) rb.watched = true;
        if (lb.choixFait && !rb.choixFait) rb.choixFait = lb.choixFait;
      }
    }
    /* Filet « Bilans hebdomadaires » (2026-12-05) : union par id
       des bilans livrés — le watched local gagne, les entrées
       locales absentes de l'état adopté sont conservées (même
       patron que les scènes d'introduction). */
    for (const lb of prevReadyBilans) {
      if (!lb || !lb.id) continue;
      const rb = P.readyBilans.find(b => b && b.id === lb.id);
      if (!rb) P.readyBilans.push(lb);
      else {
        if (lb.watched && !rb.watched) rb.watched = true;
        /* Réponses du questionnaire de fin de bilan : écrites par
           l'APPLI seule (le MJ ne les modifie jamais) — la valeur
           locale gagne toujours sur un instantané distant plus
           ancien (answers encore null côté base). */
        if (lb.answers != null && rb.answers == null) rb.answers = lb.answers;
      }
    }
    /* Filet « Scènes libres » (2026-12-06) : union par id des
       scènes libres livrées — le watched local gagne, les entrées
       locales absentes de l'état adopté sont conservées (même
       patron que les Bilans hebdomadaires). */
    for (const ls of prevReadyScenes) {
      if (!ls || !ls.id) continue;
      const rs = P.readyScenes.find(s => s && s.id === ls.id);
      if (!rs) P.readyScenes.push(ls);
      else if (ls.watched && !rs.watched) rs.watched = true;
    }
    /* Filet « Départ annoncé » (2026-12-03) : l'annonce locale
       survit à l'adoption (état adopté basé sur un instantané
       antérieur à l'émission du choix) — SAUF si l'état adopté
       livre déjà la scène d'échange correspondante (departedId
       apparié à residentId) : l'annonce est alors soldée. */
    if (prevDepartAnnounced && prevDepartAnnounced.residentId) {
      const delivered = P.readyDepartures.some(d => d && d.departedId === prevDepartAnnounced.residentId);
      if (delivered) { if (P.departAnnounced && P.departAnnounced.residentId === prevDepartAnnounced.residentId) P.departAnnounced = null; }
      else if (!P.departAnnounced || P.departAnnounced.residentId !== prevDepartAnnounced.residentId) P.departAnnounced = prevDepartAnnounced;
    }
    /* Filet « Boîte aux lettres » (2026-12-03) : union par id des
       lettres des partis — le read local gagne sur les entrées
       partagées (une lettre lue ne redevient jamais non lue), les
       entrées locales absentes de l'état adopté sont conservées. */
    for (const ll of prevMailboxLetters) {
      if (!ll || !ll.id) continue;
      const rl = P.mailboxLetters.find(l => l && l.id === ll.id);
      if (!rl) P.mailboxLetters.push(ll);
      else if (ll.read && !rl.read) rl.read = true;
    }
    {
      const byId = new Map();
      for (const v of P.feteVouchers) if (v && v.id) byId.set(v.id, v);
      for (const v of prevFeteVouchers) if (v && v.id && !byId.has(v.id)) byId.set(v.id, v);
      P.feteVouchers = [...byId.values()];
    }
    /* Filet « choix de départ » (2026-12-03) : P.reserveChoiceSent
       est le filet anti-réémission du choix de départ émis
       par l'appli (input reserve_choice). Lecture
       de la réponse MJ via le choix en attente de l'état MJ
       (MJ.pendingReserveChoice, normalisé au chargement) :
       - choix DISPARU (soldé par le MJ) → le filet est EFFACÉ :
         le déménagement a été appliqué, une future attente pourra
         recevoir un nouveau choix ;
       - choix TOUJOURS en attente sur le MÊME axe (le MJ ne l'a
         pas encore appliqué, ou sa réponse contredit le choix
         émis) → le filet local est CONSERVÉ : l'appli ne réémet
         pas et affiche le choix comme transmis ;
       - choix en attente sur un AUTRE axe → l'ancien choix a été
         soldé entre-temps : le filet est effacé. */
    if (prevReserveChoiceSent) {
      const pendMJ = (typeof MJ !== "undefined" && MJ) ? MJ.pendingReserveChoice : null;
      if (!pendMJ) P.reserveChoiceSent = null;
      else if (pendMJ.axis === prevReserveChoiceSent.axis) P.reserveChoiceSent = prevReserveChoiceSent;
      else P.reserveChoiceSent = null;
    } else {
      P.reserveChoiceSent = normReserveChoiceSent(P.reserveChoiceSent);
    }
    /* Filet « résultats d'examen » : un résultat local absent de
       l'état adopté (instantané MJ plus ancien que la complétion de
       l'examen) est conservé — l'examen d'une journée ne se refait
       jamais, et le MJ doit recevoir le résultat. */
    for (const lr of prevExamResults) {
      if (lr && lr.gameDate && !P.examResults.some(e => e && e.gameDate === lr.gameDate)) P.examResults.push(lr);
    }
    delete P._fresh; // l'état adopté devient l'état de référence, synchronisé
    migrateColisCatalogue(); // refonte 2026-12-02 : l'état adopté peut encore porter d'anciens ids de colis (réserve, missions)
    save(); // persiste l'adoption en local ; la pousse débouncée repart avec la nouvelle révision
  } catch (e) { /* base injoignable : l'état local fait foi */ }
  finally { sbBootSyncDone = true; } // à partir d'ici seulement, les pousses player_state sont autorisées
}
/* ── Verrou des pointages par procuration (demande du joueur,
   2026-12-01) ──
   Le verrou quotidien (Boisson / Effort / Japonais) lit P.stamps —
   le champ de l'ÉTAT PARTAGÉ : un pointage écrit par le MJ par
   procuration dans player_state (étude faite avec l'assistant,
   repas photographié en discussion…) verrouille donc le bouton dès
   l'adoption de l'état (démarrage, ou retour au premier plan — voir
   la resynchro plus bas), avec le même rendu qu'un pointage fait
   dans l'appli (renderSaisieLocks). Symétriquement, une adoption ne
   doit JAMAIS déverrouiller une carte : si l'état local porte un
   pointage d'aujourd'hui absent de l'état adopté (instantané MJ
   plus ancien), on le conserve. */
function preserveTodayStamps(prevStamps, newP) {
  if (!newP.stamps) newP.stamps = {};
  for (const axis of ["eau", "combat", "psy", "electrik", "spectre"]) {
    const local = prevStamps && prevStamps[axis], distant = newP.stamps[axis];
    if (local && local.date === todayStr() && !(distant && distant.date === todayStr())) newP.stamps[axis] = local;
  }
}
/* ── Filet d'adoption des champs des axes futurs (PRÉ-CÂBLAGE,
   2026-12-02) ──
   Même esprit que preserveTodayStamps : une adoption basée sur un
   instantané MJ plus ancien ne doit jamais effacer ce que le joueur
   vient de faire aujourd'hui — efforts Sol cochés (union des listes
   du jour), compteur de contacts Normal (le plus avancé gagne),
   niveau d'énergie du jour (conservé s'il est absent du distant). */
function preserveTodayFuture(prevSol, prevContacts, prevEnergie, newP) {
  const t = todayStr();
  const localSol = (prevSol && prevSol.date === t && Array.isArray(prevSol.list)) ? prevSol.list : [];
  const distSol = (newP.solEfforts && newP.solEfforts.date === t && Array.isArray(newP.solEfforts.list)) ? newP.solEfforts.list : [];
  const unionSol = [...new Set([...distSol, ...localSol])];
  if (unionSol.length) newP.solEfforts = { date: t, list: unionSol };
  else if (!newP.solEfforts || typeof newP.solEfforts !== "object" || Array.isArray(newP.solEfforts) || !Array.isArray(newP.solEfforts.list)) newP.solEfforts = { date: null, list: [] };
  const lc = (prevContacts && prevContacts.date === t && typeof prevContacts.count === "number") ? prevContacts.count : 0;
  const dc = (newP.normalContacts && newP.normalContacts.date === t && typeof newP.normalContacts.count === "number") ? newP.normalContacts.count : 0;
  if (lc > dc) newP.normalContacts = { date: t, count: lc };
  else if (!newP.normalContacts || typeof newP.normalContacts !== "object" || Array.isArray(newP.normalContacts) || typeof newP.normalContacts.count !== "number") newP.normalContacts = { date: null, count: 0 };
  if (prevEnergie && prevEnergie.date === t && typeof prevEnergie.niveau === "number" && !(newP.energie && newP.energie.date === t)) newP.energie = prevEnergie;
  else if (!newP.energie || typeof newP.energie !== "object" || Array.isArray(newP.energie)) newP.energie = { date: null, niveau: null };
}
/* Lit l'état MJ depuis Supabase et le réassemble dans la forme exacte
   de state.json (les champs `_ord` du seed sont retirés au passage). */
async function loadMJFromSupabase() {
  const rows = async p => (await sbFetch(p)).json();
  const [gs, residents, missions, offers, scripts] = await Promise.all([
    rows("game_state?id=eq.1&select=data"),
    rows("residents?select=data"),
    rows("missions?select=data"),
    rows("shop_offers?select=data"),
    rows("aparte_scripts?select=id,data")
  ]);
  if (!gs.length || !gs[0].data || !gs[0].data.village) throw new Error("game_state vide");
  const core = gs[0].data;
  const clean = list => list.map(r => { const d = Object.assign({}, r.data); const ord = d._ord || 0; delete d._ord; return { d, ord }; })
                            .sort((a, b) => a.ord - b.ord).map(x => x.d);
  const scriptMap = {};
  for (const row of scripts) scriptMap[row.id] = row.data;
  return {
    version: core.version, publishedAt: core.publishedAt,
    village: core.village, gauges: core.gauges, opening: core.opening,
    residents: clean(residents), missions: clean(missions),
    shop: { offers: clean(offers), rerollCost: core.shopMeta.rerollCost, visibleCount: core.shopMeta.visibleCount },
    scripts: scriptMap,
    // BOOSTERS (2026-12-02) : le catalogue de cartes vit dans
    // game_state.data.cardCatalogue (écrit par le MJ) ; absent = null,
    // la section boosters de la boutique s'affiche alors « bientôt ».
    cardCatalogue: Array.isArray(core.cardCatalogue) ? core.cardCatalogue : null,
    // REGISTRE DES SETS (passage de set, 2026-12-02) :
    // game_state.data.cardSets = [{ set, name, total }] écrit par le
    // MJ — LECTURE SEULE côté appli (noms affichés : boutique,
    // albums, trophées, révision) ; absent = repli « Set N » et nom
    // historique codé pour le Set 1 (voir bcSetName).
    cardSets: Array.isArray(core.cardSets) ? core.cardSets : null,
    // RELATIONS ENTRE RÉSIDENTS (2026-12-02) : game_state.data.
    // relations = { "idA|idB": 1..8 } écrit par le MJ — lu par les
    // bulles de l'overworld (voir RELATION_PHRASES plus bas) ; la
    // valeur ne doit JAMAIS être affichée. Absent = null (repli :
    // niveau 5 pour toutes les paires).
    relations: (core.relations && typeof core.relations === "object" && !Array.isArray(core.relations)) ? core.relations : null,
    // BASSIN DE TITRES D'APARTÉS (2026-12-02) : game_state.data.
    // aparteTitles = { universal: [123], t35: [33], t45: [23],
    // ultra: [7] } écrit par le MJ — la boutique y TIRE ses offres
    // (voir drawShopSelection) ; absent ou vide = null, et la
    // boutique retombe sur les offres publiées (shop_offers +
    // rotation shopOffset), comportement historique.
    aparteTitles: (core.aparteTitles && typeof core.aparteTitles === "object" && !Array.isArray(core.aparteTitles)) ? core.aparteTitles : null,
    // CHOIX DE DÉMÉNAGEMENT À LA RÉSERVE (2026-12-03) :
    // game_state.data.pendingReserveChoice = { axis, arrivedId,
    // candidateIds, createdAt } posé par le guetteur quand un type
    // dépasse 5 résidents — NORMALISÉ (objet valide ou null) ;
    // absent ou invalide = null, aucune carte sur l'accueil.
    pendingReserveChoice: normPendingReserveChoice(core.pendingReserveChoice, clean(residents)),
    // ÉVOLUTIONS PAR BOUTON (demande du joueur, 2026-12-08) :
    // game_state.data.evolutionPrep = { [residentId]: paquet } écrit
    // par le MJ EN AMONT, dès qu'un résident est prêt pour un jalon
    // (ou prêt sauf sa condition d'espèce, la quête faisant le reste) :
    // nouvelle espèce/dex, 2ᵉ compétence, nouveau caractère public,
    // scène d'évolution complète, baisses de relations pré-tirées.
    // Quand TOUTES les conditions du jalon sont vertes côté appli ET
    // que le paquet existe, la fiche affiche un bouton qui applique
    // l'évolution IMMÉDIATEMENT au toucher (voir applyEvolution).
    // Absent ou invalide = null, aucun bouton (comportement historique).
    evolutionPrep: (core.evolutionPrep && typeof core.evolutionPrep === "object" && !Array.isArray(core.evolutionPrep)) ? core.evolutionPrep : null
  };
}
/* ── Mention de synchro (correctif validé par le joueur, 2026-12-01) ──
   L'appli note l'heure de sa dernière LECTURE EN LIGNE réussie
   (persistée en localStorage). Au démarrage : si l'état affiché est
   bien celui lu en ligne (état MJ ET état joueur), aucune mention ;
   si un repli a servi (state.json ou état local), une ligne discrète
   « Dernière synchro : HH:MM » apparaît dans le pied de page. */
const SYNC_LS = "bourgPointage.lastSync.v1";
let mjOnline = false, playerOnline = false;
function noteSyncOk() { try { localStorage.setItem(SYNC_LS, String(Date.now())); } catch (e) {} }
function renderSyncNote() {
  const el = $("#sync-note");
  if (!el) return;
  if (mjOnline && playerOnline) { el.classList.add("hidden"); el.textContent = ""; return; }
  let ts = 0;
  try { ts = +(localStorage.getItem(SYNC_LS) || 0); } catch (e) {}
  el.textContent = ts
    ? `Dernière synchro : ${new Date(ts).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`
    : "Dernière synchro : jamais (état local)";
  el.classList.remove("hidden");
}
async function loadMJState() {
  if (SB_ON) {
    try { const mj = await loadMJFromSupabase(); mjOnline = true; noteSyncOk(); return mj; }
    catch (e) { /* base injoignable ou vide : repli state.json */ }
  }
  try {
    const res = await fetch(window.APP_CONFIG.STATE_URL, { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  } catch (e) { return null; }
}

/* ── Journée de jeu affichée sur l'écran des saisies (correctif
   validé par le joueur, 2026-12-01) : la date de la journée EN
   COURS, calculée avec la frontière 04:00 (todayStr) — à 3 h du
   matin, c'est encore la veille. ── */
const MOIS_FR = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
function renderSaisiesDay() {
  const el = $("#saisies-day-line");
  if (!el) return;
  const [, m, d] = todayStr().split("-").map(Number);
  el.textContent = `Journée du ${d === 1 ? "1er" : d} ${MOIS_FR[m - 1]} — se termine à 4 h 00`;
  renderSaisiesOkubaChip(); // le badge « ! » de la puce Okuba suit l'état du quiz
  renderPauseUI();
  renderPeseeCard(); // la ligne « Dernière pesée » de l'encart replié
  renderRappelCard(); // l'état du rappel du soir (activé ou non sur cet appareil)
}

/* ── MODE PAUSE / ABSENCE (validé par le joueur, 2026-12-02) ──────
   Interrupteur dans l'écran des saisies : le joueur part quelques
   jours → le village se met en pause. Côté appli, presque rien ne
   change : les pointages restent possibles, un bandeau discret
   signale la pause sur l'accueil. C'est le GUETTEUR qui change de
   comportement (horloges de conséquences figées, événements
   suspendus — voir INFRA et l'étape 0bis du guetteur). État :
   P.pauseMode = { active, since } ; absent → inactif. */
function normPauseMode(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return { active: false, since: null };
  return { active: v.active === true, since: (v.active === true && typeof v.since === "string") ? v.since : null };
}
/* ── POIDS CIBLE & SEUIL DE PROTÉINES (décisions du joueur
   n°39 et n°31, 2026-12-06) ─────────────────────────────────────
   poidsCibleKg : nombre fini > 0, sinon null — aucune valeur par
   défaut n'est jamais inventée (le MJ pose la valeur initiale en
   base, le joueur la modifie dans « Ma progression »). */
function normPoidsCible(v) {
  return (typeof v === "number" && Number.isFinite(v) && v > 0) ? v : null;
}
/* Mode protéines du Dojo : "masse" ou "perte" (défaut). */
function normDojoProteinesMode(v) {
  return v === "masse" ? "masse" : "perte";
}
/* Poids le plus récent du journal des pesées (entrée à la date la
   plus tardive portant un kg numérique), ou null si aucune pesée. */
function dernierPoidsKg() {
  const log = (Array.isArray(P && P.weightLog) ? P.weightLog : [])
    .filter(w => w && w.d && typeof w.kg === "number" && Number.isFinite(w.kg))
    .slice().sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  return log.length ? log[log.length - 1].kg : null;
}
/* Seuil de protéines du moment (décision n°31) : ratio du mode
   Dojo en cours (perte = 1,3 g/kg ; masse = 1,8 g/kg) appliqué au
   poids le plus récent, arrondi au gramme. Aucun poids connu →
   repli historique de 120 g. C'est le SEUL effet du bouton Dojo :
   ni calories, ni autres jugements, ni paliers ne changent. */
function proteinesSeuil() {
  const mode = normDojoProteinesMode(P && P.dojoProteinesMode);
  const ratio = mode === "masse" ? 1.8 : 1.3;
  const poids = dernierPoidsKg();
  const seuil = (poids !== null) ? Math.round(ratio * poids) : 120;
  return { mode, ratio, poids, seuil };
}
/* ── PETITE LIGNE DISCRÈTE DU DOJO (décision n°31 + précision du
   joueur, 2026-12-06) : le réglage du mode protéines n'est PAS un
   gros interrupteur — c'est une petite ligne de texte tactile,
   tout en bas de l'écran du Dojo, en caractères réduits et couleur
   douce. Elle montre le mode en cours et le seuil calculé du
   moment ; un toucher bascule entre « Perte de poids » et
   « Prise de masse » (les deux seules positions). */
function dojoProteinesLineHTML() {
  const ps = proteinesSeuil();
  return `<p class="dojo-prot-line"><button type="button" id="dojo-prot-toggle" class="dojo-prot-toggle" aria-label="Changer le mode protéines du Dojo">Mode protéines : <strong>${ps.mode === "masse" ? "Prise de masse" : "Perte de poids"}</strong> · seuil du moment : ${ps.seuil} g <span class="dojo-prot-hint">(toucher pour changer)</span></button></p>`;
}
function setDojoProteinesMode(mode) {
  P.dojoProteinesMode = normDojoProteinesMode(mode);
  save(); // chemin de sauvegarde normal de l'appli (local + pousse Supabase)
  const line = $("#dojo-prot-toggle");
  if (line) { const wrap = line.closest(".dojo-prot-line"); if (wrap) wrap.outerHTML = dojoProteinesLineHTML(); bindDojoProteinesLine(); }
}
function bindDojoProteinesLine() {
  const btn = $("#dojo-prot-toggle");
  if (btn) btn.addEventListener("click", () => setDojoProteinesMode(normDojoProteinesMode(P.dojoProteinesMode) === "masse" ? "perte" : "masse"));
}
/* Compteur des apartés payés du jour (prix progressifs, 2026-12-03) :
   forme saine = { date: "YYYY-MM-DD" (journée de jeu) ou null,
   count: entier ≥ 0 }. Toute autre forme retombe au compteur vierge. */
function normAparteDay(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return { date: null, count: 0 };
  return {
    date: typeof v.date === "string" && v.date ? v.date : null,
    count: (typeof v.count === "number" && Number.isFinite(v.count) && v.count > 0) ? Math.floor(v.count) : 0
  };
}
const pauseActive = () => !!(P && P.pauseMode && P.pauseMode.active === true);
function renderPauseUI() {
  const on = pauseActive();
  /* Contrôle segmenté DS (volet C n°12) : deux boutons, l'état
     courant est enfoncé/actif (classe .is-active + aria-pressed). */
  const btnActif = $("#btn-pause-actif");
  if (btnActif) {
    btnActif.classList.toggle("is-active", !on);
    btnActif.setAttribute("aria-pressed", String(!on));
  }
  const btnPause = $("#btn-pause-pause");
  if (btnPause) {
    btnPause.classList.toggle("is-active", on);
    btnPause.setAttribute("aria-pressed", String(on));
  }
  const state = $("#pause-state-line");
  if (state) {
    if (on && P.pauseMode.since) {
      const dt = new Date(P.pauseMode.since);
      state.textContent = `En pause depuis le ${isNaN(dt) ? "" : dt.toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "Asia/Tokyo" })} — rien ne se dégrade, le village t'attend.`;
    } else if (on) state.textContent = "Le village est en pause — rien ne se dégrade, il t'attend.";
    else state.textContent = "Le village vit normalement.";
  }
  const banner = $("#home-pause-banner");
  if (banner) {
    banner.classList.toggle("hidden", !on);
    if (on) banner.innerHTML = `<span class="hpb-ico">${icon("moon-stone")}</span><span><strong>Village en pause</strong> — bon repos ! Rien ne se dégrade pendant ton absence.</span>`;
  }
}
function setPauseMode(on) {
  if (!P) return;
  if (on === pauseActive()) { renderPauseUI(); return; } // déjà dans l'état demandé : aucun journal, aucune bascule
  P.pauseMode = { active: on, since: on ? new Date().toISOString() : null };
  logInput("mode_pause", { active: on });
  save();
  renderPauseUI();
  toast(on ? "🌙 Village en pause — bon repos ! Rien ne se dégradera pendant ton absence." : "☀️ Le village se réveille — bon retour !", 4200);
}
function togglePauseMode() { setPauseMode(!pauseActive()); }

/* ── Utilitaires ──────────────────────────────────────────────── */
let toastTimer = null;
/* FILE D'ATTENTE DES TOASTS PENDANT UNE SCÈNE (signalement du
   joueur, 2026-12-07 : « Il ne faut plus que les textes se
   superposent ») — le toast (z-index 100) passait PAR-DESSUS la
   boîte de dialogue des scènes VN (événement, aparté, ouverture…)
   et les deux textes se rendaient illisibles, typiquement quand
   une mission se terminait pendant la lecture d'une scène. Règle :
   tant qu'un lecteur de scène est ouvert (#vn-overlay ou
   #aparte-overlay visible), toast() ne montre RIEN — le message
   part en file et s'affiche, dans l'ordre, une fois la scène
   terminée (flushToastQueue, retentée par le ticker des missions
   et à la fermeture des lecteurs). Les effets du message (crédits
   de Potins, etc.) ont déjà eu lieu chez l'appelant : seule la
   NOTIFICATION est différée, jamais perdue. */
let toastQueue = [];
let toastShowing = false;
function sceneOverlayOpen() {
  return ["#vn-overlay", "#aparte-overlay"].some(s => { const el = $(s); return el && !el.classList.contains("hidden"); });
}
function toast(msg, ms = 3400) {
  if (sceneOverlayOpen()) { toastQueue.push({ msg, ms }); return; }
  showToast(msg, ms);
}
function showToast(msg, ms = 3400) {
  const t = $("#toast");
  if (!t) { toastQueue.push({ msg, ms }); return; }
  /* Un toast peut porter UNE icône d'interface en tête via icon()
     (HTML <img class="pix-icon">, volet C n°9) : dans ce seul cas le
     message est rendu en HTML ; tout autre message reste en texte
     brut (textContent), comme avant. */
  if (typeof msg === "string" && msg.includes('<img class="pix-icon"')) t.innerHTML = msg;
  else t.textContent = msg;
  t.classList.remove("hidden");
  toastShowing = true;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.classList.add("hidden"); toastShowing = false; flushToastQueue(); }, ms);
}
function flushToastQueue() {
  if (toastShowing || sceneOverlayOpen() || !toastQueue.length) return;
  const next = toastQueue.shift();
  showToast(next.msg, next.ms);
}
function addPotins(n, label) {
  P.potins += n;
  if (label) P.dayLog.push({ date: todayStr(), label, potins: n });
  save(); renderBandeau();
}
function addGauge(axis, pts, label) {
  if (pts <= 0) { save(); return; }
  if (typeof P.gauges[axis] !== "number") P.gauges[axis] = 0; // axe fraîchement débloqué : la jauge joueur peut ne pas exister encore localement
  P.gauges[axis] += pts;
  const seuil = MJ.gauges[axis].seuil;
  if (P.gauges[axis] >= seuil) {
    P.gauges[axis] -= seuil;
    P.arrivalsPending += 1;
    toast(`✨ La jauge ${MJ.gauges[axis].label} est pleine ! Un nouvel habitant approche du village — le MJ annoncera son arrivée.`, 6000);
  }
  if (label) P.dayLog.push({ date: todayStr(), label, potins: 0 });
  save(); renderBandeau();
}

/* Paire de personnages, ordre indifférent (apartés : scripts, demandes, livraisons). */
function samePair(a1, a2, b1, b2) { return (a1 === b1 && a2 === b2) || (a1 === b2 && a2 === b1); }

/* ── Navigation ───────────────────────────────────────────────── */
/* Bouton Retour du téléphone (Android) branché sur la navigation
   interne — History API (demande du joueur, 2026-12-04). Chaque écran
   devient une étape d'historique (pushState dans showScreen) et
   chaque overlay ouvert aussi (MutationObserver sur la classe
   « hidden ») ; au popstate, on ferme d'abord l'overlay visible — via
   SON PROPRE bouton/fonction de fermeture, jamais un masquage sec —
   sinon on revient à l'écran précédent. Depuis l'accueil (état racine
   posé en replaceState à l'amorçage), Retour garde le comportement
   normal du téléphone : il quitte l'appli — l'utilisateur n'est
   JAMAIS piégé. Sur iPhone (pas de touche Retour), le mécanisme est
   inerte : les boutons « ← Retour » internes ne changent pas.
   Fermeture d'un overlay par son bouton : son entrée d'historique
   est marquée « dépensée » puis, si elle est toujours l'étape
   courante, consommée aussitôt par un history.back() différé (le
   Retour suivant repart donc directement vers l'écran précédent) ;
   si un enchaînement l'a recouverte (scène qui en ouvre une autre),
   elle reste « dépensée » et sera sautée au prochain popstate par un
   enchaînement history.back() interne au gestionnaire. */
const BP_NAV_SCREENS = ["home", "saisies", "event", "progression", "mailbox", "galerie", "pokedex", "collection", "trophees", "lieu", "village"];
const bpNav = { stack: [{ screen: "home", overlay: null, spent: false }], idx: 0, screen: "home", applying: false };
history.replaceState({ bp: 1, idx: 0, screen: "home", overlay: null }, "");
function bpNavPush(screen, overlay) {
  bpNav.stack.length = bpNav.idx + 1; // toute branche « avant » abandonnée est tronquée
  bpNav.stack.push({ screen, overlay, spent: false });
  bpNav.idx++;
  history.pushState({ bp: 1, idx: bpNav.idx, screen, overlay }, "");
}
function bpNavMarkSpent(overlayId) {
  for (let i = bpNav.idx; i >= 0; i--) {
    const e = bpNav.stack[i];
    if (!e.overlay) break; // ne jamais chercher sous l'entrée de l'écran courant
    if (e.overlay === overlayId && !e.spent) { e.spent = true; return e; }
  }
  return null;
}
/* Fermeture d'un overlay par son propre bouton : si son entrée est
   toujours l'étape courante et qu'aucun autre overlay ne s'est
   ouvert entre-temps, on la consomme aussitôt (history.back()
   différé, traité par le gestionnaire de popstate comme un
   atterrissage sur l'écran déjà affiché) — ainsi le Retour système
   suivant repart directement vers l'écran précédent, sans pression
   « morte ». Le différé laisse passer les enchaînements synchrones
   (fin de scène qui ouvre l'overlay suivant : revmodes → révision,
   VN → quiz…) : dans ce cas un overlay est visible, on ne consomme
   pas et l'entrée reste simplement « dépensée ». */
function bpNavScheduleConsume(entry) {
  setTimeout(() => {
    if (bpNav.applying) return;
    if (bpNav.stack[bpNav.idx] !== entry || !entry.spent) return;
    if (!history.state || !history.state.bp || history.state.idx !== bpNav.idx) return;
    if (bpTopVisibleOverlay()) return;
    history.back();
  }, 0);
}
/* Appelé en tête de showScreen : pousse une étape si l'écran change
   vraiment (garde anti-doublon : même écran = rien). Pendant un
   popstate (applying), se contente de suivre l'écran affiché. */
function bpNavScreenShown(name) {
  if (bpNav.applying) { bpNav.screen = name; return; }
  if (name === bpNav.screen) return;
  for (let i = bpNav.idx; i >= 0 && bpNav.stack[i].overlay; i--) bpNav.stack[i].spent = true; // overlays abandonnés par le changement d'écran
  bpNav.screen = name;
  bpNavPush(name, null);
}
/* Fermeture d'un overlay par SON chemin canonique : clic sur son
   propre bouton ✕/Passer/Fermer quand il existe (l'effet est alors
   strictement celui du bouton, y compris ses refus éventuels), sinon
   sa fonction de fermeture nommée, sinon masquage simple. */
const BP_OVERLAY_CLOSE_BTN = {
  "fiche-overlay": "#btn-close-fiche", "gauge-overlay": "#btn-close-gauge",
  "missions-overlay": "#btn-close-missions", "chantier-overlay": "#btn-close-chantier",
  "missions-home-overlay": "#btn-close-missions-home", "mission-story-overlay": "#btn-close-mission-story",
  "quiz-overlay": "#btn-close-quiz", "gallery-overlay": "#btn-close-gallery",
  "gallery-del-overlay": "#btn-close-gallery-del", "colis-del-overlay": "#btn-close-colis-del",
  "letter-overlay": "#btn-close-letter", "vn-overlay": "#vn-skip", "aparte-overlay": "#ap-close",
  "booster-overlay": "#btn-close-booster", "card-overlay": "#btn-close-cardview",
  "revision-overlay": "#btn-close-revision", "exam-overlay": "#btn-close-exam",
  "revmodes-overlay": "#btn-close-revmodes",
  "meal-overlay": "#btn-close-meal", "protein-overlay": "#btn-close-protein"
};
function bpNavCloseOverlay(id) {
  const sel = BP_OVERLAY_CLOSE_BTN[id];
  const btn = sel ? $(sel) : null;
  if (btn) { btn.click(); return; }
  if (id === "trophy-overlay" && typeof closeTrophyCeleb === "function") { closeTrophyCeleb(); return; }
  const el = $("#" + id); if (el) el.classList.add("hidden");
}
/* Overlay visible « du dessus » : le dernier dans l'ordre du document
   parmi ceux qui sont affichés (les confirmations del-* sont après
   leur parent dans le HTML). */
const bpOverlayEls = $$(".overlay, .vn-overlay");
function bpTopVisibleOverlay() {
  let top = null;
  for (const el of bpOverlayEls) if (!el.classList.contains("hidden")) top = el.id;
  return top;
}
/* Ouvertures/fermetures d'overlays : le retrait de « hidden » pousse
   une étape ; son retour (fermeture par le bouton propre de
   l'overlay) marque l'étape « dépensée ». Chaque overlay est observé
   individuellement et les transitions sont reconstruites record par
   record (oldValue en chaîne, état courant pour le dernier record)
   pour ne rater aucun enchaînement rapide (ex. revmodes qui se ferme
   quand la révision s'ouvre). Les changements de classe sans effet
   sur « hidden » (event-priority, dim…) sont ignorés. */
const bpOverlayHiddenState = new Map(bpOverlayEls.map(el => [el.id, el.classList.contains("hidden")]));
const bpOverlayObserver = new MutationObserver(recs => {
  const byEl = new Map();
  for (const r of recs) {
    if (r.attributeName !== "class") continue;
    if (!byEl.has(r.target)) byEl.set(r.target, []);
    byEl.get(r.target).push(r);
  }
  for (const [el, list] of byEl) {
    const id = el.id;
    const hiddenOf = v => v ? v.split(/\s+/).includes("hidden") : bpOverlayHiddenState.get(id);
    let prev = hiddenOf(list[0].oldValue);
    for (let i = 0; i < list.length; i++) {
      const next = i + 1 < list.length ? hiddenOf(list[i + 1].oldValue) : el.classList.contains("hidden");
      if (prev !== next && !bpNav.applying) {
        if (!next) bpNavPush(bpNav.screen, id); // ouverture
        else { const e = bpNavMarkSpent(id); if (e) bpNavScheduleConsume(e); } // fermeture par son propre bouton
      }
      prev = next;
    }
    bpOverlayHiddenState.set(id, prev);
  }
});
bpOverlayEls.forEach(el => bpOverlayObserver.observe(el, { attributes: true, attributeOldValue: true, attributeFilter: ["class"] }));

window.addEventListener("popstate", e => {
  const st = e.state;
  bpNav.applying = true;
  try {
    /* Entrée d'atterrissage : celle de la pile si elle correspond,
       sinon reconstruite depuis l'état (rechargement en plein
       parcours : la pile repart de l'accueil, l'état fait foi et un
       overlay inconnu y est traité comme déjà dépensé). */
    let landed = null, landedIdx = 0;
    if (st && st.bp && BP_NAV_SCREENS.includes(st.screen)) {
      landedIdx = typeof st.idx === "number" ? st.idx : 0;
      const mine = bpNav.stack[landedIdx];
      landed = (mine && mine.screen === st.screen && mine.overlay === st.overlay)
        ? mine : { screen: st.screen, overlay: st.overlay || null, spent: !!st.overlay };
    } else {
      landed = { screen: "home", overlay: null, spent: false }; landedIdx = 0;
    }
    /* Marche avant vers un écran ou un overlay : un overlay ne se
       rouvre jamais tout seul ; un écran, si. */
    if (landedIdx > bpNav.idx) {
      bpNav.idx = landedIdx;
      if (landed.overlay) landed.spent = true;
      if (landed.screen !== bpNav.screen) { bpNav.screen = landed.screen; showScreen(landed.screen); }
      return;
    }
    const openId = bpTopVisibleOverlay();
    if (openId) {
      if (landed.overlay === openId) { bpNav.idx = landedIdx; return; } // atterrissage sur l'état de cet overlay : rien à fermer
      bpNavCloseOverlay(openId);
      if (!$("#" + openId).classList.contains("hidden")) {
        /* Fermeture refusée par l'overlay lui-même (scène d'événement
           prioritaire : elle se lit jusqu'au bout, comme avec son
           bouton Fermer) : on revient sur son étape, sans rien casser. */
        history.forward();
        return;
      }
      bpNavMarkSpent(openId);
      bpNav.idx = landedIdx;
      if (landed.overlay) {
        const lo = $("#" + landed.overlay);
        if (lo && !lo.classList.contains("hidden")) return; // overlay parent encore ouvert : on s'arrête dessus
        history.back(); return; // overlay d'atterrissage déjà fermé : sauter son entrée
      }
      if (landed.screen !== bpNav.screen) { bpNav.screen = landed.screen; showScreen(landed.screen); }
      return;
    }
    /* Aucun overlay visible : entrée overlay déjà fermée par son
       bouton → la sauter ; sinon retour d'écran ordinaire. */
    bpNav.idx = landedIdx;
    if (landed.overlay) { if (landedIdx > 0) history.back(); return; }
    if (landed.screen !== bpNav.screen) { bpNav.screen = landed.screen; showScreen(landed.screen); }
  } finally { bpNav.applying = false; }
});

function showScreen(name) {
  bpNavScreenShown(name);
  if (name !== "lieu") restoreLieuPanels(); // quitter un écran de lieu remet ses panneaux en place
  $$(".screen").forEach(s => s.classList.add("hidden"));
  $("#screen-" + name).classList.remove("hidden");
  window.scrollTo({ top: 0 });
  if (name === "village") { renderVillagePanels(); startVillageAnim(); }
  else stopVillageAnim();
  if (name === "saisies") { ticketsFoldOpen = false; provisionalFoldOpen = false; mealJournalFoldOpen = false; cardFoldOpen = {}; renderDayLog(); renderSaisieLocks(); renderMealJournal(); renderProvisional(); renderSaisiesDay(); }
  if (name === "lieu") { cardFoldOpen = {}; renderCardFolds(); } // REPLI DES ENCARTS : le dépliage manuel se referme quand on quitte l'écran (Pointeuse comme lieux)
  if (name === "event") { renderEvent(); const evA = currentEvent(); if (evA && evA.missionId) marquerMissionSpecialeVue(evA.missionId); } // FLÈCHE D'ATTENTION : ouvrir l'écran Événement = avoir aperçu sa mission spéciale
  if (name === "progression") renderProgression();
  if (name === "galerie") renderGalerie();
  if (name === "mailbox") renderMailbox();
  if (name === "pokedex") renderPokedex();
  if (name === "collection") renderCollection();
  if (name === "trophees") renderTropheesScreen();
  if (name === "home") renderHome();
  updateAttentionArrow(); // FLÈCHE D'ATTENTION (2026-12-05) : visible seulement sur l'accueil et le Village
}
$$("[data-back]").forEach(b => b.addEventListener("click", () => showScreen(b.dataset.back)));
$("#btn-go-saisies").addEventListener("click", () => showScreen("saisies"));
$("#home-progress-card").addEventListener("click", () => showScreen("progression"));
/* Entrée UNIQUE vers le village : la carte-bannière en haut de
   l'accueil. Le bouton autonome « Aller au village » a été supprimé
   le 2026-12-01 à la demande du joueur (deux entrées, c'était trop). */
$("#home-banner").addEventListener("click", () => showScreen("village"));

/* ── Fond d'en-tête en roulement hebdomadaire (choix du joueur,
   2026-12-03) ───────────────────────────────────────────────────
   Quatre fonds doux (assets/header-bg/) se relaient : 7 (village
   à l'aube, volée de Roucool) → 8 (collines au crépuscule,
   Ronflex endormi) → 11 (village au soir, Évoli sur un toit) →
   12 (lac brumeux, Lokhlass) → retour à 7. Rotation DÉTERMINISTE
   et 100 % automatique : le fond courant se déduit de la date,
   bascule chaque VENDREDI à la frontière de journée de jeu
   (04:00), sans aucune action du MJ ni du guetteur. ANCRE : le
   vendredi 27 novembre 2026 (journée de jeu) ouvre le cycle sur
   le fond 7 — la semaine d'intégration affiche donc le 7, puis
   le 8 le vendredi suivant, etc. Si l'intégration glissait
   au-delà du vendredi 4 décembre 2026 à 04:00, décaler l'ancre
   de 7 jours pour conserver « première semaine = fond 7 ».
   Côté CSS (voir #bandeau dans styles.css), l'image est ancrée
   en haut en « 100% auto » : elle ne se déporte jamais quand
   l'en-tête grandit. */
const HEADER_BG_FILES = ["fond-7.jpg", "fond-8.jpg", "fond-11.jpg", "fond-12.jpg"];
const HEADER_BG_ANCHOR = Date.UTC(2026, 10, 27); // vendredi 27 novembre 2026
function headerBgFileFor(date) {
  const g = new Date(date.getTime() - 4 * 3600 * 1000); // journée de jeu (bascule à 04:00)
  const day = Date.UTC(g.getFullYear(), g.getMonth(), g.getDate());
  const weeks = Math.floor((day - HEADER_BG_ANCHOR) / (7 * 86400 * 1000));
  return HEADER_BG_FILES[((weeks % 4) + 4) % 4];
}
function applyHeaderBg() {
  const b = $("#bandeau");
  if (b) b.style.setProperty("--bandeau-img", `url("assets/header-bg/${headerBgFileFor(new Date())}")`);
}

/* ── Bandeau & accueil ────────────────────────────────────────── */
function renderBandeau() {
  applyHeaderBg();
  $("#bandeau-potins").innerHTML = `${icon("potins")} ${P.potins} Potins`;
  const bp = $("#bandeau-baies");
  if (bp) bp.innerHTML = `${baiesIconHTML()} ${typeof P.baies === "number" ? P.baies : 0} Baies`;
  /* Jauges de l'en-tête ENTIÈREMENT pilotées par les données
     (règle du joueur, 2026-12-03) : une pastille par axe ACTIF —
     présent dans game_state.data.gauges (MJ.gauges) ET valorisé
     dans les jauges du joueur — triées selon l'ordre canonique
     AXES_ORDER ; un axe absent de l'ordre canonique (futur) se
     range à la fin. Le jour où un axe se débloque, sa jauge
     apparaît ici SANS aucun changement de code. La mise en page
     (.mini-gauge en flex avec retour à la ligne) absorbe la
     croissance jusqu'aux 9 axes : l'en-tête grandit en hauteur
     et le fond, ancré en haut, ne bouge pas. */
  const activeAxes = AXES_ORDER.filter(a => MJ.gauges[a] && typeof P.gauges[a] === "number")
    .concat(Object.keys(MJ.gauges || {}).filter(a => !AXES_ORDER.includes(a) && typeof P.gauges[a] === "number"));
  $("#bandeau-gauges").innerHTML = activeAxes.map(a => {
    const g = MJ.gauges[a], v = P.gauges[a];
    return `<button type="button" class="mini-gauge mg-${a}" data-gauge="${a}" title="Jauge ${g.label} — toucher pour le détail"><span class="mg-label"><span class="mg-name">${axisIcon(a, "ti-mini")}${g.label}</span><span>${v}/${g.seuil}</span></span><span class="mg-bar"><span class="mg-fill" style="width:${Math.min(100, v / g.seuil * 100)}%"></span></span></button>`;
  }).join("");
}
/* Détail d'une jauge au toucher (modale, fermeture au ✕ ou au toucher
   hors fenêtre — comme la fiche d'habitant du village). Le bandeau est
   re-rendu souvent : l'écouteur est délégué, posé une seule fois. */
$("#bandeau-gauges").addEventListener("click", e => {
  const btn = e.target.closest("[data-gauge]");
  if (btn) openGauge(btn.dataset.gauge);
});
/* ═══ LE BAZAR — écran-carrefour de la boutique (demande du joueur,
   2026-12-02) ═══ La Boutique devient un carrefour à DEUX boutiques :
   un HUB (#shop-hub, design néon rétro arcade tranché par le joueur)
   avec deux énormes boutons côte à côte — BOOSTERS à gauche, APARTÉS
   à droite — et deux SOUS-VUES dans le même panneau
   (#shop-view-boosters / #shop-view-apartes), chacune avec retour au
   hub. Réorganisation de NAVIGATION uniquement : achat et ouverture
   des boosters, demandes d'aparté et reroll gardent leurs mécaniques
   et leurs conteneurs, déplacés tels quels dans les sous-vues.
   Le nom du carrefour vit dans CETTE constante — un seul endroit
   pour le changer : le titre du hub et les libellés de retour en
   dérivent (renderShopHub). */
const SHOP_NAME = "Le Bazar";
let shopView = "hub";       // sous-vue affichée du panneau boutique
let shopViewWanted = "hub"; // sous-vue demandée à la prochaine ouverture (consommée par openLieu)
function setShopView(v) {
  shopView = v;
  const hub = $("#shop-hub"), bv = $("#shop-view-boosters"), av = $("#shop-view-apartes");
  if (hub) hub.classList.toggle("hidden", v !== "hub");
  if (bv) bv.classList.toggle("hidden", v !== "boosters");
  if (av) av.classList.toggle("hidden", v !== "apartes");
}
/* Ouvrir le lieu Boutique SUR une sous-vue donnée (hub par défaut) :
   openLieu consomme shopViewWanted à l'ouverture, puis le remet à
   « hub » — le bâtiment, l'onglet et la puce du village arrivent
   donc toujours sur le carrefour. */
function openShopAt(view) { shopViewWanted = view; openLieu("boutique"); }
/* Compteur Potins CLiquable (demande du joueur, 2026-12-01) :
   toucher la pilule « N Potins » du bandeau ouvre la Boutique,
   depuis n'importe quel écran puisque le bandeau est toujours
   visible. L'écouteur est posé une seule fois sur l'élément :
   renderBandeau ne réécrit que son innerHTML, il survit à tous les
   re-rendus. Aucun effet sur le reste de l'en-tête : les mini-jauges
   gardent leur propre délégation (détail au toucher), le nom du
   village et les LED ne sont pas interactifs.
   PROFONDEUR DES PILULES (2026-12-02) : chaque monnaie mène
   DIRECTEMENT à sa boutique — Potins → APARTÉS, Baies → BOOSTERS. */
$("#bandeau-potins").addEventListener("click", () => openShopAt("apartes"));
/* Pilule Baies (2026-12-02) : la monnaie des boosters — accès direct
   à la boutique des boosters du Bazar. */
$("#bandeau-baies").addEventListener("click", () => openShopAt("boosters"));
/* Navigation interne du Bazar : les deux gros boutons du hub et les
   boutons « retour » des sous-vues. Éléments statiques du panneau :
   écouteurs posés une seule fois — le panneau se déplace entre le
   village et l'écran de lieu, les écouteurs le suivent. */
const hubBtnB = $("#hub-btn-boosters"); if (hubBtnB) hubBtnB.addEventListener("click", () => setShopView("boosters"));
const hubBtnA = $("#hub-btn-apartes"); if (hubBtnA) hubBtnA.addEventListener("click", () => setShopView("apartes"));
$$("[data-shop-back]").forEach(b => b.addEventListener("click", () => setShopView("hub")));
function openGauge(axis) {
  const g = MJ.gauges[axis];
  if (!g) return;
  const v = P.gauges[axis], reste = Math.max(0, g.seuil - v);
  const pct = Math.min(100, Math.round(v / g.seuil * 100));
  $("#gauge-content").innerHTML = `
    <div class="gauge-modal">
      <div class="gauge-modal-top">
        ${axisIcon(axis)}
        <div>
          <h4>${g.label}</h4>
          <p class="res-note">L'axe de ${g.lieu} — chaque jauge pleine fait venir un nouvel habitant.</p>
        </div>
      </div>
      <div class="gauge-bar mg-${axis}"><span class="mg-bar"><span class="mg-fill" style="width:${pct}%"></span></span></div>
      <p class="fiche-row"><span class="fiche-label">Progression</span><span><strong>${v}/${g.seuil}</strong> points</span></p>
      ${v >= g.seuil
        ? `<p class="fiche-row"><span class="fiche-label">Avant l'arrivée</span><span>Jauge pleine — <strong>un Pokémon arrive !</strong></span></p>`
        : `<p class="fiche-row"><span class="fiche-label">Avant l'arrivée</span><span>${reste > 1 ? `Plus que <strong>${reste} points</strong>` : `Plus que <strong>1 point</strong> !`}</span></p>`}
      <p class="gauge-how">Se remplit avec ${AXIS_REAL[axis]}.</p>
      ${P.arrivalsPending ? `<p class="gauge-how">${icon("lucky-egg")} Une arrivée est déjà en attente — le MJ l'annoncera très bientôt !</p>` : ""}
    </div>`;
  $("#gauge-overlay").classList.remove("hidden");
}
function closeGauge() { $("#gauge-overlay").classList.add("hidden"); }
$("#btn-close-gauge").addEventListener("click", closeGauge);
$("#gauge-overlay").addEventListener("click", e => { if (e.target.id === "gauge-overlay") closeGauge(); });

/* Les jauges vivent dans le bandeau (mini-barres des 4 axes) : la
   grande section détaillée « Prochaines arrivées » de l'accueil
   faisait doublon avec lui — supprimée le 2026-12-01 à la demande du
   joueur. Le DÉTAIL de chaque jauge reste accessible AU CLIC sur sa
   mini-jauge : une modale (même esprit que la fiche Pokémon du
   village) affiche progression, points restants avant l'arrivée et
   comment la jauge se remplit. */
/* Icônes de types officielles : sprite SVG défini dans index.html
   (pastille ronde colorée + pictogramme blanc, comme la planche des jeux). */
const axisIcon = (a, cls = "") => `<svg class="type-icon ${cls}" aria-hidden="true"><use href="#type-${a}"/></svg>`;
/* Icônes PIXEL ART de l'interface (demande du joueur, 2026-12-01 :
   aucune icône « qui ressemble à un emoji ») — sprites d'objets
   officiels des jeux (PokeAPI/sprites, dossier items : lucky-egg,
   miracle-seed, soda-pop, protein, moon-stone, sun-stone,
   heart-scale, town-map, poke-ball) + icônes dessinées dans le même
   style DS (assets/icons/, générées par work/gen-icons.py).
   EXCEPTION MAISON : la monnaie Potins a sa propre icône originale,
   une THÉIÈRE DORÉE en pixel art (« spill the tea »,
   assets/icons/potins.png, choisie par le joueur le 2026-12-01) —
   elle remplace partout l'ancienne pépite PokeAPI (bandeau, prix de
   la boutique, récompenses de missions, gains). Les emojis restants
   vivent dans les TEXTES (toasts, contenus de scènes, vignettes de
   missions venues des données MJ), pas dans les pictogrammes. */
const icon = n => `<img class="pix-icon" src="assets/icons/${n}.png" alt="" aria-hidden="true">`;
/* Icône des BAIES (2026-12-02) : assets/baies-icon.png, pixel art
   assorti à la théière des Potins. Repli propre si le fichier
   manque : l'image se remplace par une pastille 🫐. */
const baiesIconHTML = () => `<img class="pix-icon" src="assets/baies-icon.png" alt="" aria-hidden="true" onerror="this.outerHTML='🫐'">`;
const iconXL = n => `<img class="pix-icon-xl" src="assets/icons/${n}.png" alt="" aria-hidden="true">`;
/* « Comment ça se remplit » par axe (ancien texte des cartes détaillées). */
const AXIS_REAL = {
  combat: "ton sport et tes protéines",
  plante: "tes repas équilibrés",
  eau: "tes boissons non sucrées",
  psy: "ton japonais"
};
function renderHome() {
  $("#home-opening-cta").classList.toggle("hidden", P.openingSeen);
  renderPauseUI(); // bandeau « Village en pause » de l'accueil (mode pause)
  renderAparteAlert();
  renderFeteCard();
  renderFetePrepNote();
  renderOuvertureCard(); // OUVERTURE IMMINENTE (2026-12-15) : carte « Un lieu se prépare… » tant qu'un Grand Chantier récupéré attend l'ouverture du guetteur
  renderVisiteCard();
  renderReturnCard();
  renderDepartChoiceCard();
  renderDepartureCard();
  renderArrivalSoonCard(); // JAUGE PLEINE (demande du joueur, 2026-12-20) : bandeau persistant « Un nouveau Pokémon va arriver » tant qu'une arrivée est en attente
  renderArrivalCard();
  renderSceneCard(); // SCÈNES LIBRES (2026-12-06) : carte des scènes déposées non regardées (intro, tutoriel…)
  renderBranchCard(); // CHOIX D'EMBRANCHEMENT (2026-12-29) : carte des scènes de choix d'évolution non regardées
  renderBilanFocus(); // pas de carte bilan sur l'accueil : le signal est le stand sur la place (2026-12-05)
  renderMailboxCard();
  renderEventBanner();
  renderAbsenceCard();
  renderCelebrationCards();
  renderHomeMissionsCard();
  renderLifeTrace();
  updateAttentionArrow(); // FLÈCHE D'ATTENTION (2026-12-05) : recalculée à chaque rendu de l'accueil
  /* La carte « L'état du village, en un coup d'œil » a été RETIRÉE
     le 2026-12-02 au soir à la demande du joueur (il ne la lisait
     jamais) : simple affichage, aucune donnée ni mécanique n'en
     dépendait — les écrans détaillés gardent toutes les infos. */
}
/* ── TRACE DE VIE (immersion, choix du joueur 2026-12-04, idée 8) :
   un petit mot épinglé sur l'accueil, en écho à la vie du village —
   une scène de vie quotidienne d'un résident, stable pour la
   journée (hash de la date de jeu). Aucune donnée de jeu secrète :
   que des faits publics du village.
   AVIS DE RETOUR DE MISSION SUPPRIMÉS (décision du joueur,
   2026-12-07, trois versions) : la trace affichait autrefois, en
   priorité, un avis « <équipe> sont rentrés de la mission… — le
   village en parle encore » pour la dernière mission récupérée.
   Le joueur a choisi la suppression complète : ces avis ne sont
   plus ni affichés ni générés (le branchement qui les composait
   est retiré). Les missions se terminent normalement —
   récompenses, retours des résidents, histoires de mission
   relisibles à la Galerie / aux Archives : seul l'encart de
   notification disparaît. ── */
function renderLifeTrace() {
  const box = $("#home-life-trace");
  if (!box || !P || !MJ) return;
  const residents = (MJ.residents || []).filter(r => r.status === "resident");
  if (!residents.length) { box.classList.add("hidden"); box.innerHTML = ""; return; }
  const gd = todayStr();
  let h = 0; for (const c of gd) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  let text = null, rid = null;
  {
    const r = residents[h % residents.length]; rid = r.id;
    const pool = [
      `${r.name} a arrosé les fleurs de la place ce matin.`,
      `${r.name} a réparé un banc près de la fontaine.`,
      `${r.name} a nourri les oiseaux de la place.`,
      `${r.name} a balayé les marches de la Pointeuse.`,
      `${r.name} a aidé Okuba à graisser les engrenages de la Pointeuse.`,
      `${r.name} a rangé les étals du marché.`,
      `${r.name} a regardé les nuages depuis le ponton de la Source.`,
      `${r.name} a déposé une fleur devant la Bibliothèque.`,
      `${r.name} a fait une petite sieste sous le grand arbre.`,
      `${r.name} a laissé un mot sur le tableau du Bazar : « Belle journée au village ! »`
    ];
    text = pool[(h >> 3) % pool.length];
  }
  const r = residentById(rid);
  if (!r) { box.classList.add("hidden"); return; }
  box.innerHTML = `<img src="${villageSprite(r.dex)}" alt=""><p>${text}</p>`;
  box.classList.remove("hidden");
}
/* Carte d'annonce de l'accueil : un aparté livré et pas encore regardé
   attend le joueur. Le bouton joue la scène directement (lecteur VN) ;
   une fois lue jusqu'au bout, la carte disparaît (renderHome est
   rappelé à la fin de la lecture). */
function renderAparteAlert() {
  const card = $("#home-aparte-card");
  if (!card || !P) return;
  const prets = (P.readyApartes || []).filter(r => !r.watched);
  if (!prets.length) { card.classList.add("hidden"); card.innerHTML = ""; return; }
  const r0 = prets[0];
  const duo = [residentById(r0.firstId)?.name, residentById(r0.secondId)?.name].filter(Boolean).join(" & ");
  card.innerHTML = `
    <span class="aa-emoji">${iconXL("curtains")}</span>
    <span class="aa-text"><strong>${prets.length > 1 ? `${prets.length} apartés t'attendent` : "Un aparté t'attend"}</strong><small>« ${r0.title} »${duo ? ` — ${duo}` : ""}</small></span>
    <button class="action-btn aa-btn" data-ready-play="${r0.id}">Regarder</button>`;
  card.classList.remove("hidden");
  card.querySelector("[data-ready-play]").addEventListener("click", () => playReadyAparte(r0.id));
}

/* Carte « Résultats d'hier » de l'accueil : SUPPRIMÉE le
   2026-12-06 (décision du joueur — épuration de l'accueil : le
   résumé de la veille n'a plus AUCUN affichage sur l'accueil, pas
   seulement après lecture). L'élément #home-results-card et sa
   fonction de rendu ont été retirés (index.html + ici). Les
   DONNÉES P.dayResults subsistent telles quelles : le MJ continue
   de les écrire à la clôture et « Ma progression » s'en sert
   (progressionData) — seul l'affichage d'accueil disparaît. Le
   champ dayResultsSeen et son filet d'adoption sont conservés
   pour compatibilité des états existants, sans effet d'affichage. */

/* Carte « Pendant ton absence » (correctif validé par le joueur,
   2026-12-01) : à l'ouverture, les missions terminées pendant
   l'absence du joueur dont la récompense n'a pas encore été
   récupérée (st.recapPending, posé par la bascule de démarrage —
   voir le ticker des missions) sont récapitulées sur l'accueil.
   L'état des missions fait foi, pas un compteur : la carte se
   recalcule à chaque rendu de l'accueil et disparaît dès que les
   récompenses sont récupérées (bouton « Récupérer »). */
/* Marque une mission « récompense récupérée » (audit d'équilibrage,
   2026-12-01) : alimenté par TOUS les chemins qui créditent une
   récompense de mission — claimCelebration, carte « Pendant ton
   absence », versement immédiat du ticker en pleine session. Un id
   n'en est JAMAIS retiré : syncPlayerFromMJ s'en sert pour forcer
   recapPending=false / colisDone=true sur l'état adopté, afin
   qu'une adoption basée sur un instantané antérieur à la
   récupération ne rende ni la récompense ni le bonus de colis
   réclamables une seconde fois (miroir du filet celebratedMissions). */
function markMissionClaimed(mid) {
  if (!Array.isArray(P.claimedMissions)) P.claimedMissions = [];
  if (!P.claimedMissions.includes(mid)) P.claimedMissions.push(mid);
  /* RETOUR DE QUÊTE D'ÉVOLUTION (demande du joueur, 2026-12-08) :
     récupérer la récompense d'une quête d'évolution fait revenir le
     Pokémon concerné ÉVOLUÉ — l'évolution préparée par le MJ
     s'applique dans la foulée, scène comprise (applyEvolution).
     Tous les chemins de récupération passent par ici. En cas
     d'échec, le bouton de la fiche et le MJ prennent le relais. */
  const m = MJ && (MJ.missions || []).find(x => x.id === mid);
  if (m && m.evolutionQuest && m.questFor) {
    const qr = residentById(m.questFor);
    if (qr && evolutionPrepFor(qr, jalonDone(qr, 1) ? 2 : 1)) {
      setTimeout(() => { applyEvolution(m.questFor, { viaQuest: true }); }, 350);
    }
  }
}
/* Récompenses MIXTES Potins + Baies (décision du joueur, 2026-12-02) :
   une mission peut porter rewardBaies (optionnel, défaut 0) en plus
   de rewardPotins — à la récupération, les DEUX soldes sont crédités
   et les deux gains affichés (« +30 Potins · +10 Baies »). Les
   missions sans rewardBaies restent des récompenses Potins seules :
   affichages et toasts inchangés pour elles. */
const missionBaies = m => (m && m.rewardBaies) || 0;
const rewardBaiesSuffix = m => missionBaies(m) > 0 ? ` · +${missionBaies(m)} Baies` : "";
const rewardBaiesIconSuffix = m => missionBaies(m) > 0 ? ` · +${missionBaies(m)} ${baiesIconHTML()}` : "";
function creditMissionBaies(m) { const b = missionBaies(m); if (b > 0) P.baies = (P.baies || 0) + b; return b; }
function absencePending() {
  if (!P || !MJ) return [];
  return Object.entries(P.missions)
    .filter(([, st]) => st.status === "terminee" && st.recapPending)
    .map(([mid]) => ({ mid, m: MJ.missions.find(x => x.id === mid) }))
    .filter(x => x.m);
}
function renderAbsenceCard() {
  const card = $("#home-absence-card");
  if (!card || !P) return;
  const pend = absencePending();
  if (!pend.length) { card.classList.add("hidden"); card.innerHTML = ""; return; }
  const total = pend.reduce((s, x) => s + (x.m.rewardPotins || 0), 0);
  const totalB = pend.reduce((s, x) => s + missionBaies(x.m), 0);
  const n = pend.length;
  card.innerHTML = `
    <span class="aa-emoji">${iconXL("lucky-egg")}</span>
    <span class="aa-text"><strong>Pendant ton absence</strong><small class="aa-total">${n} mission${n > 1 ? "s" : ""} terminée${n > 1 ? "s" : ""} · +${total} Potins${totalB ? ` · +${totalB} Baies` : ""} à récupérer</small></span>
    <button class="action-btn aa-btn" id="btn-claim-absence">Récupérer</button>`;
  card.classList.remove("hidden");
  card.querySelector("#btn-claim-absence").addEventListener("click", () => {
    let total2 = 0, totalB2 = 0, bonusColis = 0, bonusColisB = 0;
    const colisLines = [];
    for (const { mid, m } of absencePending()) {
      P.missions[mid].recapPending = false; markMissionClaimed(mid); total2 += m.rewardPotins || 0; totalB2 += missionBaies(m);
      // Bonus de colis : appliqués par applyColisCompletion (Potins
      // et Baies crédités là-bas, une seule fois) — ici on ne fait
      // que les compter pour le total annoncé.
      const cc = applyColisCompletion(mid);
      if (cc) { bonusColis += cc.potins; bonusColisB += cc.baies; colisLines.push(...cc.lines); }
    }
    if (total2) P.potins += total2;
    if (totalB2) P.baies = (P.baies || 0) + totalB2;
    save(); renderBandeau(); renderHome();
    toast(`🎁 +${total2 + bonusColis} Potins${(totalB2 + bonusColisB) ? ` · +${totalB2 + bonusColisB} Baies` : ""} récupérés — les héros de ces missions sont rentrés au village.${colisLines.length ? " " + colisLines.join(" ") : ""}`, 4200);
  });
}

/* Cartes « Mission terminée » de l'accueil (demande du joueur,
   2026-12-01) : petit événement ponctuel, en haut de l'accueil —
   pour chaque mission terminée dont la récompense attend encore
   (même source que la carte « Pendant ton absence » :
   absencePending(), donc terminee + recapPending) et qui n'a pas
   encore été célébrée, une carte présente le RÉSULTAT : titre,
   équipe (sprites + noms), récompense en Potins, bouton
   « Récupérer » (même flux que le tableau : recapPending repasse à
   false et les Potins sont crédités — aucune double récupération
   possible, le drapeau fait foi) et bouton ✕ (masque la carte SANS
   récupérer : la mission reste récupérable ailleurs, comme
   aujourd'hui). Chaque mission n'est célébrée qu'UNE fois : dès
   l'affichage (accueil visible), son id rejoint
   P.celebratedMissions, champ propre au joueur que le MJ ne touche
   pas. Les missions déjà récupérées (recapPending à false) ne sont
   jamais célébrées rétroactivement. */
function renderCelebrationCards() {
  const wrap = $("#home-celebration-cards");
  if (!wrap || !P || !MJ) return;
  if (!Array.isArray(P.celebratedMissions)) P.celebratedMissions = [];
  const fresh = absencePending().filter(({ mid }) => !P.celebratedMissions.includes(mid));
  if (!fresh.length) { wrap.classList.add("hidden"); wrap.innerHTML = ""; return; }
  wrap.innerHTML = fresh.map(({ mid, m }) => {
    const team = missionTeam(P.missions[mid]);
    return `<div class="celeb-card" data-celeb="${mid}">
      <button class="celeb-close" data-celeb-close="${mid}" aria-label="Fermer sans récupérer">✕</button>
      <p class="celeb-kicker">${icon("check")} Mission terminée !</p>
      <h4 class="celeb-name">« ${m.title} »</h4>
      <p class="celeb-team">${team.map(id => { const r = residentById(id); return r ? `<span class="celeb-mate"><img src="${villageSprite(r.dex)}" alt="">${r.name}</span>` : ""; }).join("")}</p>
      <p class="celeb-reward">+${m.rewardPotins || 0} ${icon("potins")}${rewardBaiesIconSuffix(m)} à récupérer</p>
      ${colisCelebHTML(mid)}
      ${missionStory(mid) ? `<button class="buy-btn celeb-story" data-story-read="${mid}">📖 Relire l'histoire</button>` : ""}
      <button class="action-btn celeb-claim" data-celeb-claim="${mid}">Récupérer</button>
    </div>`;
  }).join("");
  wrap.classList.remove("hidden");
  // Affichée = célébrée (une seule fois) — seulement si l'accueil
  // est réellement à l'écran : un rendu en arrière-plan (boutique…)
  // ne doit pas brûler la célébration sans qu'elle ait été vue.
  const homeShown = $("#screen-home") && !$("#screen-home").classList.contains("hidden");
  if (homeShown) { for (const { mid } of fresh) P.celebratedMissions.push(mid); save(); }
  wrap.querySelectorAll("[data-celeb-close]").forEach(b => b.addEventListener("click", () => {
    const card = b.closest(".celeb-card");
    if (card) card.remove();
    if (!wrap.querySelector(".celeb-card")) { wrap.classList.add("hidden"); wrap.innerHTML = ""; }
  }));
  wrap.querySelectorAll("[data-celeb-claim]").forEach(b => b.addEventListener("click", () => claimCelebration(b.dataset.celebClaim)));
  wrap.querySelectorAll("[data-story-read]").forEach(b => b.addEventListener("click", () => openMissionStory(b.dataset.storyRead, true)));
  wrap.querySelectorAll("[data-return-play]").forEach(b => b.addEventListener("click", () => playReturnScene(b.dataset.returnPlay)));
  wrap.querySelectorAll("[data-potin-read]").forEach(b => b.addEventListener("click", () => markPotinRead(b.dataset.potinRead)));
}
/* Récupération depuis une carte de célébration : EXACTEMENT le flux
   du tableau / de la carte « Pendant ton absence » pour CETTE
   mission — recapPending repasse à false (la mission sort donc de
   absencePending() partout : accueil, modale, tableau) et la
   récompense est créditée une seule fois. */
function claimCelebration(mid) {
  const st = P.missions[mid];
  const m = MJ.missions.find(x => x.id === mid);
  if (!st || !m || !st.recapPending) { renderHome(); return; } // déjà récupérée ailleurs : rien à refaire
  st.recapPending = false; markMissionClaimed(mid);
  const gain = m.rewardPotins || 0;
  if (gain) P.potins += gain;
  const gainB = creditMissionBaies(m); // récompense mixte : les Baies éventuelles sont créditées en même temps
  const cc = applyColisCompletion(mid); // bonus du colis éventuel : appliqués ici, une seule fois
  save(); renderBandeau(); renderHome();
  toast(`🎁 +${gain} Potins${gainB ? ` · +${gainB} Baies` : ""} récupérés — ${teamNames(missionTeam(st))} rentre${missionTeam(st).length > 1 ? "nt" : ""} au village.${cc && cc.lines.length ? " " + cc.lines.join(" ") : ""}`, 4200);
}

/* ═══════════════ POP-UP DE FIN DE MISSION (demande du joueur, 2026-12-02) ═══════════════
   Quand une mission se termine, une pop-up raconte comment elle
   s'est passée : une NARRATION EN PROSE écrite par le MJ (les scènes
   dialoguées façon visual novel sont réservées aux apartés). Pour
   que la pop-up soit INSTANTANÉE à l'échéance, le MJ écrit le récit
   DÈS LE DÉPART de la mission (à son passage suivant) dans
   P.missionStories[mid] = { title, text, writtenAt } — text =
   paragraphes séparés par des sauts de ligne. Le récit ne porte
   AUCUN montant : le bloc « Ce que vous avez gagné » est rempli par
   l'appli AU MOMENT DE L'AFFICHAGE, depuis les données réelles de
   la mission (rewardPotins + rewardBaies du catalogue, effet du
   colis attaché — y compris un colis envoyé en cours de mission,
   après l'écriture du récit —, XP de la durée par membre).
   DÉTECTION (checkMissionStoryPopups, appelée au démarrage, à
   chaque synchronisation d'état et par le ticker des missions) :
   mission terminée + récompense NON récupérée (recapPending, même
   source que la carte « Pendant ton absence ») + récit présent +
   pop-up pas encore montrée (P.missionStorySeen, champ propre au
   joueur, filet d'adoption par union). Les pop-ups s'enchaînent
   UNE PAR UNE (file). Boutons : « Récupérer la récompense » (le flux
   claimCelebration existant) ou « Plus tard » (la récupération
   reste possible depuis l'écran Missions). Une mission terminée
   SANS récit n'affiche AUCUNE pop-up générique : le comportement
   actuel (section Terminées, carte de célébration) reste, et la
   pop-up arrivera quand le MJ aura écrit le récit. Tant que la
   récompense n'est pas récupérée, l'histoire reste RELISIBLE via le
   bouton « Relire l'histoire » (cartes des missions terminées,
   cartes de célébration et modale « Missions en cours » de
   l'accueil). */
function missionStoriesAll() { return (P && P.missionStories && typeof P.missionStories === "object" && !Array.isArray(P.missionStories)) ? P.missionStories : {}; }
function missionStory(mid) {
  const s = missionStoriesAll()[mid];
  return (s && typeof s.text === "string" && s.text.trim()) ? s : null;
}
function missionStoryPending() {
  if (!P || !MJ) return [];
  if (!Array.isArray(P.missionStorySeen)) P.missionStorySeen = [];
  return Object.entries(P.missions)
    .filter(([mid, st]) => st.status === "terminee" && st.recapPending && missionStory(mid) && !P.missionStorySeen.includes(mid))
    .map(([mid, st]) => ({ mid, st, m: MJ.missions.find(x => x.id === mid) }))
    .filter(x => x.m)
    .sort((a, b) => String(a.st.doneAt || "").localeCompare(String(b.st.doneAt || "")));
}
/* Bloc « Ce que vous avez gagné » : calculé EN DIRECT à l'affichage
   depuis le catalogue et l'état de la mission — jamais depuis le
   récit (qui ne connaît pas les montants, et qu'un colis envoyé en
   cours de mission rendrait faux). */
function missionStoryGainsHTML(mid) {
  const st = P.missions[mid];
  const m = MJ.missions.find(x => x.id === mid);
  if (!st || !m) return "";
  const lines = [`<p class="ms-gain-line"><strong>+${m.rewardPotins || 0} ${icon("potins")}</strong>${rewardBaiesSuffix(m)}</p>`];
  if (st.colis) {
    const calc = colisCompletionCalc(mid); // calcul PUR (rien n'est appliqué) : les lignes d'annonce du bonus
    if (calc && calc.lines.length) lines.push(...calc.lines.map(l => `<p class="ms-gain-line">${l}</p>`));
    else { const def = COLIS[colisKnownOrEnacs(st.colis.id)]; if (def) lines.push(`<p class="ms-gain-line">Colis ${st.colis.emoji} : ${def.desc}</p>`); }
  }
  const team = missionTeam(st);
  if (team.length && m.evolutionQuest) lines.push(`<p class="ms-gain-line">⭐ Quête d'évolution : la récompense est la condition d'espèce elle-même (pas d'XP)</p>`);
  else if (team.length) lines.push(`<p class="ms-gain-line">⭐ +${missionXpForDuration(m.durationMinutes)} XP pour chaque membre de l'équipe (${teamNames(team)})</p>`);
  return `<div class="ms-gains"><h4>🎁 Ce que vous avez gagné</h4>${lines.join("")}</div>`;
}
let missionStoryQueue = [];      // mids en attente d'affichage (file : une seule pop-up à la fois)
let missionStoryCurrent = null;  // mid de la pop-up DE FILE actuellement ouverte (null = aucune ; une relecture n'y touche pas)
let missionStoryShownMid = null; // mid réellement affichée dans la modale (pop-up de file ou relecture)
/* Un lecteur VN, un quiz ou une ouverture de booster à l'écran
   diffère la pop-up : elle partira dès leur fermeture (le ticker
   des missions rappelle checkMissionStoryPopups toutes les 2 s). */
function missionStoryBlockedByOverlay() {
  return ["#vn-overlay", "#aparte-overlay", "#quiz-overlay", "#booster-overlay", "#exam-overlay", "#exam-classroom-overlay", "#revmodes-overlay"].some(s => { const el = $(s); return el && !el.classList.contains("hidden"); });
}
function checkMissionStoryPopups() {
  if (!P || !MJ) return;
  for (const { mid } of missionStoryPending()) {
    if (mid !== missionStoryCurrent && mid !== missionStoryShownMid && !missionStoryQueue.includes(mid)) missionStoryQueue.push(mid);
  }
  if (!missionStoryCurrent && !missionStoryShownMid) showNextMissionStory();
}
function showNextMissionStory() {
  if (missionStoryBlockedByOverlay()) return; // différée : la file est conservée, le ticker réessaiera
  const mid = missionStoryQueue.shift();
  if (!mid) { missionStoryCurrent = null; return; }
  // Revalidation à l'affichage : la mission a pu être récupérée entre-temps.
  const st = P.missions[mid];
  if (!st || st.status !== "terminee" || !st.recapPending || !missionStory(mid)) { showNextMissionStory(); return; }
  missionStoryCurrent = mid;
  openMissionStory(mid, false);
}
/* Ouvre la modale pour une mission : récit en prose (paragraphes),
   bloc des gains calculé à l'instant, boutons Récupérer / Plus
   tard. Appelée par la file (pop-up : marquée « montrée » dès
   l'affichage — même patron que les cartes de célébration) et par
   les boutons « Relire l'histoire » (relecture : aucun marquage
   supplémentaire, la file n'est pas touchée). */
function openMissionStory(mid, reread) {
  const story = missionStory(mid);
  const m = MJ.missions.find(x => x.id === mid);
  const box = $("#mission-story-content");
  if (!story || !m || !box) return;
  missionStoryShownMid = mid;
  box.innerHTML = `
    <p class="ms-kicker">${icon("check")} Mission terminée</p>
    <h4 class="ms-title">« ${story.title || m.title} »</h4>
    ${story.title && story.title !== m.title ? `<p class="ms-mission-name">Mission : « ${m.title} »</p>` : ""}
    <div class="ms-text"></div>
    ${missionStoryGainsHTML(mid)}
    <div class="ms-actions">
      <button class="action-btn ms-claim" data-ms-claim="${mid}">Récupérer la récompense</button>
      <button class="buy-btn ms-later" data-ms-later="1">Plus tard</button>
    </div>`;
  // Le récit est inséré en TEXTE BRUT, paragraphe par paragraphe
  // (jamais en HTML : c'est un texte du MJ, comme les répliques du
  // lecteur VN qui passent par textContent).
  const textBox = box.querySelector(".ms-text");
  for (const para of story.text.split(/\n+/).map(s => s.trim()).filter(Boolean)) {
    const p = document.createElement("p");
    p.className = "ms-para";
    p.textContent = para;
    textBox.appendChild(p);
  }
  box.querySelector("[data-ms-claim]").addEventListener("click", () => claimFromMissionStory(mid));
  box.querySelector("[data-ms-later]").addEventListener("click", () => closeMissionStory());
  $("#mission-story-overlay").classList.remove("hidden");
  if (!reread && !P.missionStorySeen.includes(mid)) { P.missionStorySeen.push(mid); save(); } // affichée = montrée, une seule fois
}
function closeMissionStory() {
  $("#mission-story-overlay").classList.add("hidden");
  const wasQueued = !!missionStoryShownMid && missionStoryShownMid === missionStoryCurrent;
  missionStoryShownMid = null;
  if (wasQueued) { missionStoryCurrent = null; showNextMissionStory(); }
}
function claimFromMissionStory(mid) {
  $("#mission-story-overlay").classList.add("hidden");
  const wasQueued = missionStoryCurrent === mid;
  if (wasQueued) missionStoryCurrent = null;
  missionStoryShownMid = null;
  claimCelebration(mid); // flux existant : recapPending → false, crédits Potins/Baies/colis, toast, renderHome
  if (!$("#missions-overlay").classList.contains("hidden")) renderMissions();
  if (!$("#screen-event").classList.contains("hidden")) renderEvent();
  if (wasQueued) showNextMissionStory();
}
$("#btn-close-mission-story").addEventListener("click", () => closeMissionStory()); // le ✕ vaut « Plus tard »
$("#mission-story-overlay").addEventListener("click", e => { if (e.target.id === "mission-story-overlay") closeMissionStory(); });

/* ═══════════════ ENCART « MISSIONS EN COURS » DE L'ACCUEIL ═══════════════
   (demande du joueur, 2026-12-01) Troisième encart de l'accueil, sous
   les deux bannières : le nombre de missions en cours et les SPRITES
   des absents (résolveur villageSprite, comme la carte du village),
   animés d'un petit sautillement décalé — ils « sont en action ».
   Au clic : une MODALE par-dessus l'accueil (aucune navigation),
   regroupée PAR MISSION : titre, heure de fin (« se termine à
   16 h 42 », restant « dans 2 h 14 ») et l'équipe absente (sprite +
   nom). En bas, section séparée pour les missions terminées dont la
   récompense attend (même source que la carte « Pendant ton
   absence » : absencePending()). Les missions EN COURS viennent
   de la source unique missionsEnCours() — les instances
   P.missions au statut "encours", partagée avec le résumé
   « L'état du village » (voir le correctif du 2026-12-02 sur
   missionsEnCours) — calculée au moment du rendu / de
   l'ouverture, aucun refetch. */
/* SOURCE DE VÉRITÉ UNIQUE des missions en cours (correctif du
   2026-12-02, bug signalé par le joueur à 11:08) : les INSTANCES
   `P.missions` au statut "encours" — et rien d'autre. La carte
   « Missions en cours » de l'accueil, sa modale ET le résumé
   « L'état du village » passent TOUS par cette fonction.
   Cause de l'ancien bug : la carte et la modale joignaient les
   instances au catalogue `MJ.missions` et ÉLIMINAIENT toute
   instance sans entrée au catalogue (`.filter(x => x.m)`), alors
   que le résumé comptait les instances directement — dès que le
   catalogue de la session ne contenait pas une mission pourtant
   bien en cours (ex. m12 et ev1-mission le 2026-12-02 : résumé
   « 2 mission(s) en cours », carte « Tout le monde est au
   village »), les deux affichages divergeaient. Désormais, une
   entrée de catalogue manquante ne fait plus disparaître la
   mission : elle reçoit un titre de repli portant son id, et
   `catalogue: false` signale aux rendus de ne pas afficher les
   chiffres (durée/récompense) inconnus. */
function missionsEnCours() {
  if (!P) return [];
  return Object.entries(P.missions || {})
    .filter(([, st]) => st && st.status === "encours")
    .map(([mid, st]) => {
      const cat = MJ && Array.isArray(MJ.missions) ? MJ.missions.find(x => x.id === mid) : null;
      return { mid, st, catalogue: !!cat, m: cat || { id: mid, title: `Mission ${mid}`, emoji: "", rewardPotins: 0, rewardBaies: 0, durationMinutes: 0 } };
    })
    .sort((a, b) => (a.st.endsAt || 0) - (b.st.endsAt || 0));
}
function renderHomeMissionsCard() {
  const card = $("#home-missions-card");
  if (!card || !P || !MJ) return;
  const list = missionsEnCours();
  const teamIds = [...new Set(list.flatMap(x => missionTeam(x.st)))];
  const shown = teamIds.slice(0, 6);
  const sprites = shown.map((id, i) => {
    const r = residentById(id);
    return r ? `<img class="hmc-sprite" style="animation-delay:${(i * 0.18).toFixed(2)}s" src="${villageSprite(r.dex)}" alt="${r.name}">` : "";
  }).join("");
  const more = teamIds.length > shown.length ? `<span class="hmc-more">+${teamIds.length - shown.length}</span>` : "";
  card.innerHTML = `
    <img class="home-card-bg" src="assets/vignettes/vignette-missions.png" alt="" aria-hidden="true"><span class="home-card-veil missions-veil" aria-hidden="true"></span>
    <span class="aa-emoji">${iconXL("hammer")}</span>
    <span class="aa-text"><strong>Missions en cours</strong><small>${list.length ? `${list.length} mission${list.length > 1 ? "s" : ""} en cours — toucher pour le détail` : "Tout le monde est au village"}</small></span>
    ${teamIds.length ? `<span class="hmc-sprites">${sprites}${more}</span>` : ""}
    <span class="hmc-chevron">›</span>`;
}
function fmtHeureFin(ts) {
  const d = new Date(ts);
  return `${d.getHours()} h ${String(d.getMinutes()).padStart(2, "0")}`;
}
function fmtDans(leftMs) {
  if (leftMs <= 0) return "à l'instant";
  const mins = Math.max(1, Math.ceil(leftMs / 60000));
  if (mins >= 60) return `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, "0")}`;
  return `${mins} min`;
}
function mhTeamHTML(st) {
  return missionTeam(st).map(id => residentById(id)).filter(Boolean)
    .map(r => `<span class="lieu-pres-chip"><img src="${villageSprite(r.dex)}" alt=""> ${r.name}</span>`).join("");
}
function openMissionsHome() {
  const body = $("#missions-home-content");
  if (!body) return;
  const list = missionsEnCours();
  const pend = absencePending();
  let html = "";
  if (!list.length && !pend.length) html = `<p class="empty-note">Aucune mission en cours : tout le monde est au village.</p>`;
  html += list.map(({ m, st, catalogue }) => `
    <div class="mh-mission">
      <h4>${m.emoji ? m.emoji + " " : ""}${m.title}</h4>
      <p class="mh-end">${icon("hourglass")} Se termine à <strong>${fmtHeureFin(st.endsAt)}</strong> · dans ${fmtDans(st.endsAt - Date.now())}</p>
      ${catalogue ? missionFiguresHTML(m, "Durée", "Récompense", { endsAt: st.endsAt }) : ""}
      ${st.colis ? `<p class="mission-colis">📦 Colis : ${st.colis.emoji} ${st.colis.label}</p>` : ""}
      <div class="mh-team">${mhTeamHTML(st)}</div>
    </div>`).join("");
  if (pend.length) {
    // absencePending() ne porte pas l'état d'assignation : l'équipe se
    // relit dans P.missions[mid].
    html += `<h4 class="mh-section">${icon("lucky-egg")} Terminée${pend.length > 1 ? "s" : ""} — récompense à récupérer</h4>` + pend.map(({ mid, m }) => `
    <div class="mh-mission done">
      <h4>${m.emoji ? m.emoji + " " : ""}${m.title}</h4>
      ${missionFiguresHTML(m, "Durée", "Récompense à récupérer")}
      <p class="mh-end">Récupère-la depuis la carte « Pendant ton absence » de l'accueil.</p>
      ${missionStory(mid) ? `<button class="buy-btn mh-story-btn" data-story-read="${mid}">📖 Relire l'histoire</button>` : ""}
      <div class="mh-team">${mhTeamHTML(P.missions[mid])}</div>
    </div>`).join("");
  }
  body.innerHTML = html;
  body.querySelectorAll("[data-story-read]").forEach(b => b.addEventListener("click", () => openMissionStory(b.dataset.storyRead, true)));
  $("#missions-home-overlay").classList.remove("hidden");
  fitMissionFigures(body); // après affichage : les pastilles se mesurent sur le cadre réel
}
function closeMissionsHome() { $("#missions-home-overlay").classList.add("hidden"); }
$("#home-missions-card").addEventListener("click", openMissionsHome);
$("#btn-close-missions-home").addEventListener("click", closeMissionsHome);
$("#missions-home-overlay").addEventListener("click", e => { if (e.target.id === "missions-home-overlay") closeMissionsHome(); });

/* ═══════════════ ÉCRAN « MA PROGRESSION » (traqueurs RÉELS) ═══════════════
   (demande du joueur, 2026-12-01) Écran PERSONNEL, distinct du jeu :
   la progression réelle du joueur — japonais révisé, jours de sport,
   protéines, alimentation, eau, pesées — en graphiques maison.
   SOURCES (contrat complet dans INFRA.md) : `P.history` (une entrée
   par journée de jeu : {d, psy, exam, effort, eau, kcal, prot,
   plante}) et `P.weightLog` ({d, kg}), écrits par le MJ dans
   player_state et seulement LUS ici — l'appli n'écrit JAMAIS ces
   champs (aucune saisie de pesée côté appli dans cette passe).
   La journée EN COURS est reconstruite depuis l'état vivant
   (stamps du jour, P.provisional pour kcal/protéines, examResults
   pour l'examen du jour, dayLog) quand l'entrée history du jour est
   absente ou partielle ; pour les jours clos, l'historique MJ fait
   foi. Les jours d'avant l'historique sont complétés au mieux par
   les signaux lisibles du dayLog local (libellés des pointages).
   SECTIONS SELON LES AXES DÉBLOQUÉS (axisUnlocked : la jauge de
   l'axe existe dans MJ.gauges — déblocage ENTIÈREMENT piloté par
   les données, amendement du joueur 2026-12-01 : aucun verrou codé
   en dur, l'ajout de la jauge par le MJ débloque partout au
   rechargement suivant) : un axe verrouillé n'affiche RIEN,
   pas même un teaser ; chaque futur axe débloqué (Grand Chantier)
   fera apparaître sa section dès qu'il entrera dans les jauges. */
let progPeriod = 28;        // période affichée : 7 | 28 | Infinity (« tout »)
let progAlimDetail = null;  // journée sélectionnée dans la grille Plante
let progCibleEditing = false; // POIDS CIBLE (2026-12-06) : formulaire de modification de l'objectif ouvert dans la carte Pesée
const DAY_MS = 86400 * 1000;
function dayAddStr(dstr, n) { return new Date(Date.parse(dstr + "T00:00:00Z") + n * DAY_MS).toISOString().slice(0, 10); }
const MOIS_COURT = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
function fmtDayCourt(dstr) { const p = String(dstr || "").split("-").map(Number); return p.length === 3 ? `${p[2]} ${MOIS_COURT[p[1] - 1]}` : String(dstr || ""); }
const fmtKg = kg => String(Math.round(kg * 10) / 10).replace(".", ",");
/* Déblocage d'un axe = sa jauge existe dans les données MJ. AUCUN
   verrou codé en dur (la liste AXES ne filtre plus ici) : quand le
   MJ ajoutera la jauge d'un axe en base (fin de Grand Chantier),
   toutes les mentions « à débloquer » (sélecteur des Pokédex,
   bouton Pokédex des lieux, sections de progression) disparaîtront
   au rechargement suivant, sans changement de code. */
function axisUnlocked(a) { return !!MJ && !!MJ.gauges && !!MJ.gauges[a]; }

function progEntryBase(d) { return { d, psy: null, exam: null, effort: null, eau: null, kcal: null, prot: null, plante: null, electrik: null, spectre: null, sol: null, feu: null, contacts: null, energie: null, junkSnacks: null }; }
/* Construit la vue fusionnée des journées : Map date -> entrée +
   l'ensemble des dates « pointées » (au moins un pointage ce jour-là,
   pour la série en cours). Ne modifie NI P.history NI P.weightLog. */
function progressionData() {
  const days = new Map(), pointes = new Set();
  const get = d => { if (!days.has(d)) days.set(d, progEntryBase(d)); return days.get(d); };
  // (1) Signaux faibles du dayLog local (jours d'avant l'historique MJ).
  for (const l of (P.dayLog || [])) {
    if (!l || !l.date) continue;
    pointes.add(l.date);
    const e = get(l.date), lab = String(l.label || "");
    if (/salle/i.test(lab)) e.effort = "salle";
    else if ((lab.indexOf("Pointage d'effort") === 0 || lab.indexOf("Effort (") === 0) && e.effort !== "salle") e.effort = "sport";
    else if (lab.indexOf("Effort : aucun") === 0 && !e.effort) e.effort = "aucun";
    if (/non sucrée/.test(lab)) e.eau = true;
    else if (lab.indexOf("Écart") === 0) e.eau = false;
    if ((lab.indexOf("Pointage d'étude") === 0 || lab.indexOf("Étude JLPT") === 0) && e.psy === null) e.psy = 2;
  }
  // Résultats définitifs de la veille : la Plante du jugement, si
  // l'historique ne la porte pas encore.
  const dr = P.dayResults;
  if (dr && dr.gameDate && typeof dr.plante === "number") get(dr.gameDate).plante = dr.plante;
  // (2) Historique MJ : fait foi, champ par champ (non-null gagne).
  const FIELDS = ["psy", "exam", "effort", "eau", "kcal", "prot", "plante", "electrik", "spectre", "sol", "feu", "contacts", "energie", "junkSnacks"];
  for (const h of (P.history || [])) {
    if (!h || !h.d) continue;
    const e = get(h.d);
    let any = false;
    for (const f of FIELDS) if (h[f] !== null && h[f] !== undefined) { e[f] = h[f]; any = true; }
    if (any) pointes.add(h.d);
  }
  // (3) Journée en cours : reconstruction depuis l'état vivant.
  const t = todayStr(), today = get(t);
  const sEau = axisStamp("eau"), sCombat = axisStamp("combat"), sPsy = axisStamp("psy");
  if (sEau) today.eau = sEau.label.indexOf("Écart") === 0 ? false : true;
  if (sCombat) {
    if (/salle/i.test(sCombat.label)) today.effort = "salle";
    else if (sCombat.label.indexOf("Aucun") === 0) today.effort = "aucun";
    else today.effort = "sport";
  }
  if (P.lastGymDate === t) today.effort = "salle";
  if (sPsy) today.psy = sPsy.label.indexOf("Aucun") === 0 ? 0 : 2;
  const pv = P.provisional;
  if (pv && pv.gameDate === t) {
    if (typeof pv.kcalEst === "number") today.kcal = pv.kcalEst;
    if (typeof pv.proteinEst === "number") today.prot = pv.proteinEst;
  }
  const er = examResultFor(t);
  if (er && er.total) today.exam = Math.round(er.score / er.total * 100);
  // Axes futurs : la journée en cours se reconstruit depuis les
  // stamps (points portés par le stamp) et les champs du jour.
  const sElectrik = axisStamp("electrik"), sSpectre = axisStamp("spectre");
  if (sElectrik && typeof sElectrik.pts === "number") today.electrik = sElectrik.pts;
  if (sSpectre && typeof sSpectre.pts === "number") today.spectre = sSpectre.pts;
  /* Écarts junk food du jour (2026-12-06) : comptés EN DIRECT depuis
     les entrées du journal portant junk === true ; pour les jours
     clos, c'est l'entrée history du MJ qui fait foi (champ
     junkSnacks, écrit à la clôture — voir INFRA.md). Traçage seul :
     aucune sanction de points. */
  today.junkSnacks = (Array.isArray(P.meals) ? P.meals : []).filter(m => m && m.date === t && m.junk === true).length;
  if (P.normalContacts && P.normalContacts.date === t && P.normalContacts.count > 0) today.contacts = P.normalContacts.count;
  if (P.energie && P.energie.date === t && typeof P.energie.niveau === "number") today.energie = P.energie.niveau;
  if (sEau || sCombat || sPsy || sElectrik || sSpectre || (pv && pv.gameDate === t) || er
    || (P.dayLog || []).some(l => l && l.date === t)) pointes.add(t);
  return { days, pointes };
}
/* Série en cours : jours pointés CONSÉCUTIFS jusqu'à aujourd'hui —
   ou jusqu'à hier si aujourd'hui n'est pas encore pointé (la série
   n'est pas rompue tant que la journée n'est pas finie). */
function progStreak(pointes) {
  let d = todayStr();
  if (!pointes.has(d)) d = dayAddStr(d, -1);
  let n = 0;
  while (pointes.has(d)) { n++; d = dayAddStr(d, -1); }
  return n;
}
function progPeriodDates(knownDates) {
  const t = todayStr();
  let start;
  if (progPeriod === Infinity) {
    start = knownDates.length ? knownDates.reduce((a, b) => (a < b ? a : b)) : dayAddStr(t, -27);
    if (start > t) start = t;
  } else start = dayAddStr(t, -(progPeriod - 1));
  const out = [];
  for (let d = start; d <= t; d = dayAddStr(d, 1)) out.push(d);
  return out;
}
/* Barres verticales maison (divs) : items = [{d, v}] (v null = jour
   sans donnée, emplacement vide) ; thr = seuil optionnel dessiné en
   tirets dans chaque piste (ex. le seuil de protéines calculé). */
function progBars(items, maxV, cls, fmtV, thr) {
  const max = Math.max(maxV || 0, 1);
  // Étiquettes de valeur : toutes si le graphique est aéré ; en mode
  // dense (> 12 barres), seulement le dernier jour et le maximum de
  // la période — sinon les libellés se chevauchent sur mobile (les
  // valeurs restent lisibles dans l'info-bulle de chaque barre).
  const vals = items.map(e => e.v).filter(v => v !== null && v !== undefined);
  const vmax = vals.length ? Math.max(...vals) : null;
  let lastMaxIdx = -1;
  items.forEach((e, i) => { if (vmax !== null && e.v === vmax) lastMaxIdx = i; });
  return `<div class="prog-bars ${cls}">${items.map((e, idx) => {
    const has = e.v !== null && e.v !== undefined;
    const showVal = has && (items.length <= 12 || idx === items.length - 1 || idx === lastMaxIdx);
    const h = has ? Math.max(5, Math.round(e.v / max * 100)) : 0;
    return `<div class="prog-bar-col" title="${fmtDayCourt(e.d)}${has ? " — " + fmtV(e.v) : " — rien de pointé"}">
      <span class="prog-bar-val">${showVal ? fmtV(e.v) : ""}</span>
      <span class="prog-bar-track">${thr ? `<span class="prog-bar-thr" style="bottom:${Math.min(100, thr / max * 100)}%"></span>` : ""}<span class="prog-bar-fill" style="height:${h}%"></span></span>
      <span class="prog-bar-day">${e.d.slice(8)}</span></div>`;
  }).join("")}</div>`;
}
/* Contrôle « objectif de poids » de la carte Pesée (décision du
   joueur n°39, 2026-12-06) : affichage de la cible en cours +
   bouton « Modifier mon objectif » ; en mode édition, une petite
   saisie (nombre + Valider / Annuler). La validation passe par
   setPoidsCible : écriture dans P + horodatage de modification +
   sauvegarde normale de l'appli (aucune écriture directe). */
function poidsCibleControlHTML() {
  const cible = normPoidsCible(P.poidsCibleKg);
  if (progCibleEditing) {
    return `<div class="prog-cible-row prog-cible-edit">
      <label for="cible-input">Objectif (kg) :</label>
      <input type="number" id="cible-input" class="prog-cible-input" min="30" max="300" step="0.1" inputmode="decimal" value="${cible !== null ? String(cible).replace(".", ",") : ""}" placeholder="75">
      <button type="button" class="action-btn prog-cible-btn" id="btn-cible-ok">Valider</button>
      <button type="button" class="action-btn prog-cible-btn alt" id="btn-cible-cancel">Annuler</button>
    </div>`;
  }
  return `<div class="prog-cible-row">
    <span class="prog-cible-label">${cible !== null ? `🎯 Objectif : <strong>${fmtKg(cible)} kg</strong>` : "🎯 Aucun objectif de poids pour l'instant"}</span>
    <button type="button" class="action-btn prog-cible-btn" id="btn-cible-edit">${cible !== null ? "Modifier mon objectif" : "Fixer mon objectif"}</button>
  </div>`;
}
function setPoidsCible(v) {
  P.poidsCibleKg = v;
  P.poidsCibleKgAt = new Date().toISOString(); // marque la modification du joueur (filet d'adoption, voir syncPlayerFromMJ)
  save();
}
/* Pesée : TOUT le journal (les pesées sont rares, la période ne les
   filtre pas). Depuis le 2026-12-06 (décision n°39) : la ligne
   d'arrivée de l'objectif du joueur (P.poidsCibleKg) est tracée
   sur la courbe quand elle existe — aucun autre commentaire de
   valeur. */
function progWeightHTML() {
  const log = (Array.isArray(P.weightLog) ? P.weightLog : [])
    .filter(w => w && w.d && typeof w.kg === "number")
    .slice().sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  if (!log.length) return `<div class="card prog-card">
    <h3>${icon("chart")} Pesée</h3>
    <p class="prog-empty">Aucune pesée pour l'instant — envoie une photo de ta balance quand tu veux.</p>
    ${poidsCibleControlHTML()}</div>`;
  const last = log[log.length - 1], first = log[0];
  const delta = Math.round((last.kg - first.kg) * 10) / 10;
  const W = 320, H = 112, PADX = 10, PADT = 16, PADB = 14;
  const cible = normPoidsCible(P.poidsCibleKg);
  const kgs = log.map(w => w.kg);
  if (cible !== null) kgs.push(cible); // la ligne d'arrivée reste dans le cadre de la courbe
  let min = Math.min(...kgs), max = Math.max(...kgs);
  if (max - min < 2) { const mid = (max + min) / 2; min = mid - 1; max = mid + 1; }
  const X = i => log.length === 1 ? W / 2 : PADX + (W - 2 * PADX) * i / (log.length - 1);
  const Y = kg => PADT + (H - PADT - PADB) * (1 - (kg - min) / (max - min));
  const pts = log.map((w, i) => `${X(i).toFixed(1)},${Y(w.kg).toFixed(1)}`).join(" ");
  const dots = log.map((w, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(w.kg).toFixed(1)}" r="3.4"><title>${fmtDayCourt(w.d)} : ${fmtKg(w.kg)} kg</title></circle>`).join("");
  const cap = (w, i, anchor) => `<text x="${X(i).toFixed(1)}" y="${(Y(w.kg) - 7).toFixed(1)}" text-anchor="${anchor}" class="prog-svg-cap">${fmtKg(w.kg)}</text>`;
  /* Balance à aiguille (immersion, choix du joueur 2026-12-04) :
     un cadran de vieille balance, l'aiguille oscille puis se pose
     sur la dernière pesée quand l'écran s'affiche. Présentation
     seule : ni objectif ni commentaire de valeur. */
  let lo = Math.floor(Math.min(...kgs) - 3), hi = Math.ceil(Math.max(...kgs) + 3);
  if (hi - lo < 10) { const m2 = (hi + lo) / 2; lo = Math.floor(m2 - 5); hi = Math.ceil(m2 + 5); }
  const ang = kg => -80 + (kg - lo) / (hi - lo) * 160;
  let ticks = "";
  for (let kg = lo; kg <= hi; kg++) {
    const a = (ang(kg) - 90) * Math.PI / 180, big = kg % 5 === 0;
    const r1 = big ? 62 : 68, r2 = 74;
    ticks += `<line x1="${(100 + r1 * Math.cos(a)).toFixed(1)}" y1="${(100 + r1 * Math.sin(a)).toFixed(1)}" x2="${(100 + r2 * Math.cos(a)).toFixed(1)}" y2="${(100 + r2 * Math.sin(a)).toFixed(1)}" class="${big ? "scale-tick-big" : "scale-tick"}"/>`;
    if (big) ticks += `<text x="${(100 + 50 * Math.cos(a)).toFixed(1)}" y="${(104 + 50 * Math.sin(a)).toFixed(1)}" class="scale-num" text-anchor="middle">${kg}</text>`;
  }
  const dial = `<svg class="scale-dial" viewBox="0 0 200 116" role="img" aria-label="Balance : dernière pesée ${fmtKg(last.kg)} kg">
    <path d="M 14 100 A 86 86 0 0 1 186 100 Z" class="scale-face"/>
    <path d="M 22 100 A 78 78 0 0 1 178 100" class="scale-rim"/>
    ${ticks}
    <g class="scale-needle" data-angle="${ang(last.kg).toFixed(1)}" style="transform:rotate(-80deg)"><line x1="100" y1="108" x2="100" y2="30"/><circle cx="100" cy="100" r="7" class="scale-hub"/></g>
  </svg>`;
  /* Ligne d'arrivée de l'objectif (décision n°39) : dorée, en
     pointillés longs, avec sa petite étiquette lisible. */
  const targetSVG = cible !== null ? `
      <line x1="${PADX}" y1="${Y(cible).toFixed(1)}" x2="${W - PADX}" y2="${Y(cible).toFixed(1)}" class="prog-target-line"></line>
      <text x="${W - PADX}" y="${(Y(cible) - 5).toFixed(1)}" text-anchor="end" class="prog-target-cap">Objectif : ${fmtKg(cible)} kg</text>` : "";
  return `<div class="card prog-card">
    <h3>${icon("chart")} Pesée</h3>
    ${dial}
    <p class="prog-big">${fmtKg(last.kg)} <small>kg</small></p>
    <p class="prog-sub">Dernière pesée : ${fmtDayCourt(last.d)}${log.length > 1 ? ` · <strong>${delta > 0 ? "+" : ""}${fmtKg(delta)} kg</strong> depuis la première (${fmtDayCourt(first.d)})` : ""} · ${log.length} pesée${log.length > 1 ? "s" : ""} au journal</p>
    <svg class="prog-weight-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Courbe des pesées">
      ${targetSVG}
      <polyline points="${pts}" fill="none"></polyline>
      ${dots}
      ${cap(first, 0, "start")}${log.length > 1 ? cap(last, log.length - 1, "end") : ""}
    </svg>
    ${poidsCibleControlHTML()}</div>`;
}
function progPsyHTML(entries, periodSet) {
  const psyItems = entries.map(e => ({ d: e.d, v: e.psy }));
  const maxPsy = Math.max(5, ...psyItems.map(i => i.v || 0));
  // Examens : % par date — historique MJ + examResults locaux (qui font foi).
  const byDate = new Map();
  for (const e of entries) if (e.exam !== null && e.exam !== undefined) byDate.set(e.d, e.exam);
  for (const r of (P.examResults || [])) {
    if (r && r.gameDate && r.total && periodSet.has(r.gameDate)) byDate.set(r.gameDate, Math.round(r.score / r.total * 100));
  }
  const examItems = [...byDate.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([d, v]) => ({ d, v }));
  // Notions à retravailler : celles du DERNIER examen passé.
  const results = (P.examResults || []).filter(r => r && r.gameDate).slice()
    .sort((a, b) => (a.gameDate < b.gameDate ? 1 : -1));
  const lastR = results[0];
  const missed = lastR && Array.isArray(lastR.missed) ? lastR.missed.filter(Boolean) : [];
  return `<div class="card prog-card">
    <h3>${icon("book")} Japonais <span class="axe-tag psy">${axisIcon("psy")}Psy · JLPT</span></h3>
    <p class="prog-sub">Points d'étude par jour</p>
    ${progBars(psyItems, maxPsy, "prog-bars-psy", v => v + " pt" + (v > 1 ? "s" : ""))}
    <p class="prog-sub">Examens de la Bibliothèque</p>
    ${examItems.length ? progBars(examItems, 100, "prog-bars-exam", v => v + " %")
      : `<p class="prog-empty">Aucun examen passé sur la période — le prochain t'attend à la Bibliothèque.</p>`}
    ${missed.length ? `<p class="prog-sub">À retravailler (examen du ${fmtDayCourt(lastR.gameDate)}) :</p>
    <div class="prog-chips">${missed.map(n => `<span class="prog-chip">${n}</span>`).join("")}</div>` : ""}
  </div>`;
}
function progSportHTML(entries) {
  const LEG = { salle: "Séance à la salle", sport: "Effort pointé", aucun: "Pointé, sans effort", vide: "Rien de pointé" };
  const cells = entries.map(e => {
    const cls = e.effort === "salle" ? "salle" : e.effort === "sport" ? "sport" : e.effort === "aucun" ? "aucun" : "vide";
    return `<div class="prog-cell ${cls}" title="${fmtDayCourt(e.d)} — ${LEG[cls]}"><span>${e.d.slice(8)}</span></div>`;
  }).join("");
  const protItems = entries.map(e => ({ d: e.d, v: e.prot }));
  /* Seuil de protéines CALCULÉ (décision n°31, 2026-12-06) :
     ratio du mode Dojo en cours × poids le plus récent (repli
     120 g sans pesée) — remplace l'ancien seuil fixe de 120 g. */
  const ps = proteinesSeuil();
  const maxProt = Math.max(150, ps.seuil, ...protItems.map(i => i.v || 0));
  return `<div class="card prog-card">
    <h3>${icon("dumbbell")} Sport <span class="axe-tag combat">${axisIcon("combat")}Combat</span></h3>
    <p class="prog-sub">Tes jours d'effort</p>
    <div class="prog-grid">${cells}</div>
    <p class="prog-legend"><span class="prog-lg prog-lg-salle"></span>Salle <span class="prog-lg prog-lg-sport"></span>Effort <span class="prog-lg prog-lg-aucun"></span>Pointé sans effort <span class="prog-lg prog-lg-vide"></span>Rien</p>
    <p class="prog-sub">Protéines par jour (seuil : ${ps.seuil} g — ${String(ps.ratio).replace(".", ",")} g/kg en mode ${ps.mode === "masse" ? "prise de masse" : "perte de poids"}, en tirets)</p>
    ${progBars(protItems, maxProt, "prog-bars-prot", v => v + " g", ps.seuil)}
  </div>`;
}
function progAlimHTML(entries) {
  const dots = entries.map(e => {
    const cls = e.plante === 5 ? "p5" : e.plante === 3 ? "p3" : e.plante === 1 ? "p1" : e.plante === 0 ? "p0" : "pnull";
    return `<button type="button" class="prog-dot ${cls}${progAlimDetail === e.d ? " sel" : ""}" data-prog-day="${e.d}" title="${fmtDayCourt(e.d)} — détail"><span>${e.d.slice(8)}</span></button>`;
  }).join("");
  const sel = entries.find(e => e.d === progAlimDetail) || null;
  const detail = sel
    ? `<strong>${fmtDayCourt(sel.d)}</strong> — ${sel.kcal !== null && sel.kcal !== undefined ? `≈ ${sel.kcal} kcal estimées` : "calories : pas encore d'estimation"} · ${sel.prot !== null && sel.prot !== undefined ? `${sel.prot} g de protéines` : "protéines : —"}${sel.plante !== null && sel.plante !== undefined ? ` · Plante : ${sel.plante} pt${sel.plante > 1 ? "s" : ""}` : ""}`
    : "Touche un jour pour voir son détail (calories estimées, protéines).";
  return `<div class="card prog-card">
    <h3>${icon("plate")} Alimentation <span class="axe-tag plante">${axisIcon("plante")}Plante</span></h3>
    <p class="prog-sub">Équilibre des repas, jour par jour (jugement du MJ)</p>
    <div class="prog-grid">${dots}</div>
    <p class="prog-legend"><span class="prog-lg prog-lg-p5"></span>Dans la cible (5) <span class="prog-lg prog-lg-p3"></span>Proche (3) <span class="prog-lg prog-lg-p1"></span>Écart (1) <span class="prog-lg prog-lg-p0"></span>Loin (0) <span class="prog-lg prog-lg-pnull"></span>Pas jugé</p>
    <p class="prog-detail" id="prog-alim-detail">${detail}</p>
  </div>`;
}
function progEauHTML(entries) {
  const dots = entries.map(e => {
    const cls = e.eau === true ? "ok" : e.eau === false ? "ko" : "null";
    const leg = e.eau === true ? "réussi" : e.eau === false ? "raté" : "non pointé";
    return `<div class="prog-dot ${cls}" title="${fmtDayCourt(e.d)} — ${leg}"><span>${e.d.slice(8)}</span></div>`;
  }).join("");
  return `<div class="card prog-card">
    <h3>${icon("soda-pop")} Eau <span class="axe-tag eau">${axisIcon("eau")}Eau</span></h3>
    <p class="prog-sub">Le défi boisson, jour par jour</p>
    <div class="prog-grid">${dots}</div>
    <p class="prog-legend"><span class="prog-lg prog-lg-ok"></span>Réussi <span class="prog-lg prog-lg-ko"></span>Raté <span class="prog-lg prog-lg-null"></span>Non pointé</p>
  </div>`;
}
/* ── Sections GÉNÉRIQUES des axes futurs (PRÉ-CÂBLAGE, 2026-12-02) ──
   Une sous-section par axe débloqué, générée depuis les champs
   history étendus (electrik/spectre/sol/feu/contacts/energie) —
   aucun code par axe : quand le MJ débloquera un axe, sa section
   apparaîtra ici dès que l'historique portera ses champs. */
function progFutureAxisHTML(entries, field, titre, maxV, fmtV) {
  const items = entries.map(e => ({ d: e.d, v: (e[field] === null || e[field] === undefined) ? null : e[field] }));
  const vals = items.filter(e => e.v !== null);
  if (!vals.length) return `<div class="card prog-card">
    <h3>${titre}</h3>
    <p class="prog-empty">Aucun pointage pour l'instant sur la période — le premier remplira ce graphique.</p></div>`;
  const total = vals.reduce((a, e) => a + e.v, 0);
  return `<div class="card prog-card">
    <h3>${titre}</h3>
    ${progBars(items, Math.max(maxV, ...vals.map(e => e.v)), "prog-bars-future", fmtV)}
    <p class="prog-note">Total sur la période : <strong>${total} point${total > 1 ? "s" : ""}</strong> · ${vals.length} jour${vals.length > 1 ? "s" : ""} pointé${vals.length > 1 ? "s" : ""}</p></div>`;
}
function progEnergieHTML(entries) {
  const labels = ["", "Au plus bas", "Bas", "Moyen", "Bien", "Au top"];
  const items = entries.map(e => ({ d: e.d, v: (e.energie === null || e.energie === undefined) ? null : e.energie }));
  const vals = items.filter(e => e.v !== null);
  if (!vals.length) return `<div class="card prog-card">
    <h3>🛋️ Énergie du jour (Normal)</h3>
    <p class="prog-empty">Aucune énergie renseignée pour l'instant — le traceur du salon dessinera ta courbe ici.</p></div>`;
  return `<div class="card prog-card">
    <h3>🛋️ Énergie du jour (Normal)</h3>
    ${progBars(items, 5, "prog-bars-energie", v => labels[v] || v)}
    <p class="prog-note">Suivi sans point : 1 = au plus bas, 5 = au top. Une barre par jour renseigné.</p></div>`;
}
function renderProgression() {
  if (!P || !MJ) return;
  const { days, pointes } = progressionData();
  const streak = progStreak(pointes);
  $("#prog-streak").innerHTML = streak > 0
    ? `${icon("flame")} Série en cours : <strong>${streak} jour${streak > 1 ? "s" : ""}</strong> pointé${streak > 1 ? "s" : ""} d'affilée`
    : `${icon("hourglass")} Aucune série en cours — un pointage aujourd'hui la relance.`;
  $$("#screen-progression .prog-period-btn").forEach(b =>
    b.classList.toggle("selected", (b.dataset.progPeriod === "all" ? Infinity : +b.dataset.progPeriod) === progPeriod));
  const known = [...days.keys(), ...((P.weightLog || []).map(w => w && w.d).filter(Boolean))];
  const dates = progPeriodDates(known);
  const periodSet = new Set(dates);
  const entries = dates.map(d => days.get(d) || progEntryBase(d));
  if (!progAlimDetail || !periodSet.has(progAlimDetail)) progAlimDetail = todayStr();
  const parts = [progWeightHTML()];
  if (axisUnlocked("psy")) parts.push(progPsyHTML(entries, periodSet));
  if (axisUnlocked("combat")) parts.push(progSportHTML(entries));
  if (axisUnlocked("plante")) parts.push(progAlimHTML(entries));
  if (axisUnlocked("eau")) parts.push(progEauHTML(entries));
  if (axisUnlocked("electrik")) parts.push(progFutureAxisHTML(entries, "electrik", "⚡ Marche du jour (Électrik)", 4, v => v + " pt" + (v > 1 ? "s" : "")));
  if (axisUnlocked("spectre")) parts.push(progFutureAxisHTML(entries, "spectre", "🛏️ Sommeil (Spectre)", 3, v => v + " pt" + (v > 1 ? "s" : "")));
  if (axisUnlocked("sol")) parts.push(progFutureAxisHTML(entries, "sol", "🔨 Efforts maison (Sol)", 10, v => v + " pts"));
  if (axisUnlocked("normal")) { parts.push(progFutureAxisHTML(entries, "contacts", "💌 Contacts retrouvés (Normal)", 2, v => v + " contact" + (v > 1 ? "s" : ""))); parts.push(progEnergieHTML(entries)); }
  if (axisUnlocked("feu")) parts.push(progFutureAxisHTML(entries, "feu", "🍳 Cuisine maison (Feu)", 5, v => v + " pts"));
  $("#prog-body").innerHTML = parts.join("");
  const nd = $("#prog-body .scale-needle");
  if (nd) requestAnimationFrame(() => requestAnimationFrame(() => { nd.style.transform = `rotate(${nd.dataset.angle}deg)`; }));
}
$$("#screen-progression .prog-period-btn").forEach(b => b.addEventListener("click", () => {
  progPeriod = b.dataset.progPeriod === "all" ? Infinity : +b.dataset.progPeriod;
  renderProgression();
}));
$("#prog-body").addEventListener("click", e => {
  if (e.target.closest("#btn-cible-edit")) { progCibleEditing = true; renderProgression(); const inp = $("#cible-input"); if (inp) { inp.focus(); inp.select(); } return; }
  if (e.target.closest("#btn-cible-cancel")) { progCibleEditing = false; renderProgression(); return; }
  if (e.target.closest("#btn-cible-ok")) {
    const inp = $("#cible-input");
    const v = inp ? parseFloat(String(inp.value).replace(",", ".")) : NaN;
    if (!Number.isFinite(v) || v < 30 || v > 300) { toast("Objectif non pris en compte : indique un poids entre 30 et 300 kg.", 3600); return; }
    setPoidsCible(Math.round(v * 10) / 10);
    progCibleEditing = false;
    renderProgression();
    toast(`🎯 Objectif mis à jour : ${fmtKg(P.poidsCibleKg)} kg — la ligne d'arrivée de ta courbe suit.`, 3600);
    return;
  }
  const d = e.target.closest("[data-prog-day]");
  if (d) { progAlimDetail = d.dataset.progDay; renderProgression(); }
});

/* ═══════════════ ÉVÉNEMENTS À PALIERS ═══════════════
   (design validé par le joueur le 2026-12-01 — voir INFRA.md)
   Le MJ suit les compteurs du village ; quand un palier est atteint,
   il tire la nature de l'événement (70 % positif / 30 % négatif),
   le prépare, puis le lance LE LENDEMAIN pour 3 jours maximum en
   écrivant dans player_state (mjRevision incrémenté) :
   - P.event = { id, title, intro, startsAt, endsAt, missionId,
     status } — intro = script VN (même format que les apartés) ;
   - la mission spéciale : une ligne ordinaire de la table missions
     portant `eventMission: true`, créée par le MJ ;
   - à la complétion de la mission, P.eventScenes reçoit la scène de
     conclusion { id, eventId, title, script, at } et P.event.status
     passe à 'termine' ; les Potins majorés sont crédités par le MJ.
   L'appli ne fait que LIRE et AFFICHER (bandeau d'accueil, écran
   Événement, album) — plus la mécanique d'équipe habituelle pour la
   mission. L'expiration est calculée côté appli : endsAt dépassé +
   mission non complétée = événement clos, même si le MJ n'a pas
   encore passé status à 'expire'. */
function currentEvent() { return (P && P.event) || null; }
function eventMissionDone(ev) {
  return !!(ev && ev.missionId && P.missions[ev.missionId] && P.missions[ev.missionId].status === "terminee");
}
/* Phase EFFECTIVE de l'événement, telle que l'appli doit l'afficher :
   'actif' (fenêtre ouverte, mission à faire), 'accompli' (mission
   terminée — conclusion écrite ou en préparation chez le MJ),
   'expire' (fenêtre refermée sans complétion). */
function eventPhase() {
  const ev = currentEvent();
  if (!ev) return null;
  if (ev.status === "termine" || eventMissionDone(ev)) return "accompli";
  if (ev.status === "expire") return "expire";
  if (ev.endsAt && Date.now() >= Date.parse(ev.endsAt)) return "expire";
  return "actif";
}
function eventScenesAll() { return (P && Array.isArray(P.eventScenes)) ? P.eventScenes : []; }
function eventSceneFor(ev) { return eventScenesAll().find(s => s.eventId === (ev && ev.id)) || null; }
/* Une mission d'événement ne peut être lancée que pendant la fenêtre
   active de SON événement ; sinon sa carte s'affiche fermée (aucun
   contrôle d'assignation), au tableau comme sur l'écran Événement. */
function eventMissionClosed(m) {
  if (!m.eventMission) return false;
  const ev = currentEvent();
  if (!ev || ev.missionId !== m.id) return true;
  return eventPhase() !== "actif";
}
function fmtEventLeft(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  if (d > 0) return `${d} j ${h} h`;
  if (h > 0) return `${h} h ${String(m).padStart(2, "0")} min`;
  if (m > 0) return `${m} min`;
  return "moins d'1 min";
}
/* Normalisation des scripts d'événement : le format canonique est
   celui des apartés — un tableau de lignes {speaker, text} (speaker =
   id de résident, « okuba » ou « narrateur »), éventuellement porté
   par un objet {title, pair, lines}. La clé « name » est acceptée
   comme alias de « speaker ». */
function sceneLines(sc) {
  const raw = Array.isArray(sc) ? sc : (sc && Array.isArray(sc.lines) ? sc.lines : []);
  return raw.map(l => ({ speaker: (l && (l.speaker ?? l.name)) || "narrateur", text: (l && l.text) || "" }));
}
function scenePair(sc) { return (sc && !Array.isArray(sc) && Array.isArray(sc.pair)) ? sc.pair : null; }

/* ── Drapeaux « vu » et résolutions des scènes inmanquables
   (2026-12-02, voir checkEventScenes plus bas) ──────────────────
   P.eventSeen = { intro: {eventId: true}, finale: {eventId: true},
   card: {eventId: true} } — le bucket « card » (2026-12-06) marque
   l'ouverture de la carte d'accueil par « Découvrir » et sert,
   avec « intro », à l'épuration de cette carte (eventConsulte)
   (champ propre au joueur, pré-semé par le MJ pour l'intro d'ev1) ;
   P.eventFinale = { [eventId]: { outcome, scene, photo, preparedAt } }
   (champ MJ, lecture seule). Normalisation défensive : toute forme
   absente ou invalide retombe sur des drapeaux vides — jamais
   d'exception, jamais de « vu » inventé. */
function normEventSeen(v) {
  const out = { intro: {}, finale: {}, card: {} };
  if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const k of ["intro", "finale", "card"]) {
      const m = v[k];
      if (m && typeof m === "object" && !Array.isArray(m)) {
        for (const [id, val] of Object.entries(m)) if (val) out[k][id] = true;
      }
    }
  }
  return out;
}
function eventSeenAll() {
  if (!P) return { intro: {}, finale: {}, card: {} };
  P.eventSeen = normEventSeen(P.eventSeen);
  return P.eventSeen;
}
/* L'événement a-t-il été CONSULTÉ par le joueur (épuration de
   l'accueil étendue, décision du joueur du 2026-12-06) : soit son
   introduction a été regardée (eventSeen.intro), soit sa carte
   d'accueil a été ouverte par « Découvrir » (eventSeen.card, posé
   au clic). Consulté → la carte « Événement en cours » quitte
   l'accueil définitivement pour cet événement et les déclencheurs
   de flèche « event » / « eventMission » s'éteignent. */
function eventConsulte(ev) {
  if (!ev) return false;
  const seen = eventSeenAll();
  return !!(seen.intro[ev.id] || (seen.card && seen.card[ev.id]));
}
function eventFinaleAll() {
  if (!P || !P.eventFinale || typeof P.eventFinale !== "object" || Array.isArray(P.eventFinale)) return {};
  return P.eventFinale;
}
/* Union des drapeaux « vu » de deux états (filet d'adoption) : un
   « vu » présent d'un côté ou de l'autre fait foi. */
function mergeEventSeen(a, b) {
  const out = normEventSeen(a);
  const bb = normEventSeen(b);
  for (const k of ["intro", "finale", "card"]) for (const id of Object.keys(bb[k])) out[k][id] = true;
  return out;
}
/* L'événement `eid` est-il encore dans sa phase active ? (Sa finale
   ne se révèle que lorsqu'il ne l'est plus : mission accomplie,
   fenêtre expirée, ou événement remplacé/retiré par le MJ.) */
function eventStillActive(eid) {
  const ev = currentEvent();
  return !!(ev && ev.id === eid && eventPhase() === "actif");
}
/* Photos de la Galerie à MASQUER : celle qu'une résolution
   d'événement référence reste invisible tant que l'événement est
   actif OU que sa finale n'a pas été lue — la surprise de fin
   d'événement ne doit pas fuiter dans la Galerie. */
function hiddenEventPhotoIds() {
  const hidden = new Set();
  if (!P) return hidden;
  const seen = eventSeenAll().finale;
  for (const [eid, f] of Object.entries(eventFinaleAll())) {
    if (!f || !f.photo) continue;
    if (eventStillActive(eid) || !seen[eid]) hidden.add(f.photo);
  }
  return hidden;
}

/* ═══════════════ PHOTO DE FIN DE SCÈNE (lot Galerie, 2026-12-02) ═══════════════
   Quand une scène a une photo liée, le lecteur l'affiche EN DERNIER
   PANNEAU, après la dernière réplique, avec la mention « Photo
   ajoutée à la galerie ». Mécanisme générique : une « ligne photo »
   ({ photoImg, photoTitle }) ajoutée à la fin des lignes jouées —
   makePlayer la rend dans le panneau #ap-photo du plateau.
   LIENS, par ordre de robustesse :
   (1) lien explicite — champ `photoId` sur l'entrée de scène, ou
       champ `aparteId` sur l'entrée gallery (livraisons futures du
       guetteur ; les finales d'événement portent déjà leur lien :
       eventFinale[eventId].photo = id d'entrée gallery) ;
   (2) REPLI pour les photos d'apartés déjà livrées (aucun lien
       écrit des deux côtés) : entrée gallery SANS missionId, non
       référencée par une finale d'événement, de MÊME TITRE que
       l'aparté et d'équipe égale aux NOMS des deux résidents de
       l'aparté ; en cas de candidates multiples, la plus proche de
       la date de livraison (readyAt). Une scène sans photo liée ne
       change pas : aucune ligne n'est ajoutée. */
function galleryDeletedSet() {
  return new Set((P && Array.isArray(P.galleryDeleted)) ? P.galleryDeleted : []);
}
/* Entrée gallery par id — jamais une photo tombstonée. (Le masquage
   des photos d'événement, lui, ne s'applique PAS ici : le lecteur
   est précisément le moment de leur révélation.) */
function galleryPhotoById(id) {
  if (!id || !P || !Array.isArray(P.gallery)) return null;
  if (galleryDeletedSet().has(id)) return null;
  return P.gallery.find(ph => ph && ph.id === id) || null;
}
function scenePhotoLine(ph, fallbackTitle) {
  if (!ph || !ph.img) return null;
  return { speaker: "narrateur", text: "Photo ajoutée à la galerie", photoImg: ph.img, photoTitle: ph.title || fallbackTitle || "" };
}
/* Lien générique porté par un objet de scène : `photoId`, ou
   `photo` quand c'est une chaîne (id d'entrée gallery). */
function linkedScenePhotoLine(obj) {
  if (!obj) return null;
  const id = obj.photoId || (typeof obj.photo === "string" ? obj.photo : null);
  return id ? scenePhotoLine(galleryPhotoById(id), obj.title) : null;
}
/* Photo liée à un aparté livré (readyApartes) : lien explicite
   d'abord (entrée.photoId, ou gallery.aparteId), repli
   titre + équipe + date ensuite. */
function aparteGalleryPhoto(entry) {
  if (!entry || !P || !Array.isArray(P.gallery)) return null;
  if (entry.photoId) { const ph = galleryPhotoById(entry.photoId); if (ph) return ph; }
  const del = galleryDeletedSet();
  const byAparte = P.gallery.find(ph => ph && ph.aparteId && ph.aparteId === entry.id && !del.has(ph.id));
  if (byAparte) return byAparte;
  const r1 = MJ ? residentById(entry.firstId) : null, r2 = MJ ? residentById(entry.secondId) : null;
  if (!r1 || !r2 || !entry.title) return null;
  const evPhotoIds = new Set(Object.values(eventFinaleAll()).map(f => f && f.photo).filter(Boolean));
  const names = [r1.name, r2.name].sort().join("|");
  const cands = P.gallery.filter(ph => ph && !ph.missionId && !ph.aparteId && !evPhotoIds.has(ph.id)
    && ph.title === entry.title && Array.isArray(ph.team)
    && [...ph.team].sort().join("|") === names && !del.has(ph.id));
  if (!cands.length) return null;
  if (cands.length === 1) return cands[0];
  const t = Date.parse(entry.readyAt || "") || 0;
  return [...cands].sort((a, b) => Math.abs((Date.parse(a.date || "") || 0) - t) - Math.abs((Date.parse(b.date || "") || 0) - t))[0];
}

/* ═══════════════ MESSAGE DE RELATION APRÈS APARTÉ (règle du joueur,
   2026-12-03) ═══════════════════════════════════════════════════════
   Quand la relation du duo a bougé pendant l'aparté, le guetteur le
   signale sur l'entrée livrée par le champ `relationChange` ("up" ou
   "down" — SENS seulement : aucun chiffre, aucune valeur, jamais).
   Le lecteur affiche alors, EN TOUT DERNIER PANNEAU (après la
   dernière réplique et après le panneau photo s'il y en a un), le
   message exact ci-dessous, dans l'ordre firstId puis secondId.
   Champ absent ou autre valeur → null : aucun panneau, comportement
   historique inchangé (non rétroactif pour les apartés déjà livrés). */
function aparteRelationLine(entry) {
  if (!entry || (entry.relationChange !== "up" && entry.relationChange !== "down")) return null;
  const r1 = MJ ? residentById(entry.firstId) : null, r2 = MJ ? residentById(entry.secondId) : null;
  if (!r1 || !r2) return null;
  const text = entry.relationChange === "up"
    ? `La relation entre ${r1.name} et ${r2.name} s'est améliorée.`
    : `La relation entre ${r1.name} et ${r2.name} s'est dégradée.`;
  return { speaker: "narrateur", text, relationNote: entry.relationChange };
}

/* ÉVÉNEMENT REMONTÉ (décision du joueur, 2026-12-05) : tant qu'un
   événement est actif, sa carte se place JUSTE SOUS les deux
   bannières fixes de l'accueil (Village puis Pointeuse), au-dessus
   de TOUT le reste du contenu dynamique — exception assumée à la
   règle d'ordre du 2026-12-03. Le déplacement est fait ici, au
   rendu : actif → la carte devient le premier élément dynamique
   (avant #home-celebration-cards) ; inactif → elle retrouve sa
   place historique (juste avant #home-life-trace), masquée, donc
   l'ordre visible est inchangé quand aucun événement n'est actif. */
function placeEventBanner() {
  const card = $("#home-event-banner");
  if (!card || !card.parentNode) return;
  const actif = !!(P && currentEvent() && eventPhase() === "actif" && !eventConsulte(currentEvent()));
  if (actif) {
    const first = $("#home-celebration-cards");
    if (first && first.parentNode && card !== first) first.parentNode.insertBefore(card, first);
  } else {
    const lt = $("#home-life-trace");
    if (lt && lt.parentNode && card.nextSibling !== lt) lt.parentNode.insertBefore(card, lt);
  }
}

/* Bandeau doré de l'accueil : visible UNIQUEMENT pendant la fenêtre
   active de l'événement ET tant qu'il n'a pas été CONSULTÉ
   (épuration de l'accueil étendue, décision du joueur du
   2026-12-06 : intro regardée ou clic « Découvrir » → la carte
   quitte l'accueil définitivement pour cet événement, comme les
   autres contenus lus ; l'événement reste actif et sa mission
   spéciale reste accessible au tableau des missions). Compte à
   rebours rafraîchi chaque seconde par l'intervalle des
   .event-countdown. */
function renderEventBanner() {
  const card = $("#home-event-banner");
  if (!card || !P) return;
  placeEventBanner();
  const ev = currentEvent();
  if (!ev || eventPhase() !== "actif" || eventConsulte(ev)) { card.classList.add("hidden"); card.innerHTML = ""; return; }
  card.innerHTML = `
    <span class="aa-emoji">${iconXL("sun-stone")}</span>
    <span class="aa-text"><strong>Événement en cours</strong><small>« ${ev.title} » — plus que <span class="event-countdown" data-ends-at="${Date.parse(ev.endsAt)}">${fmtEventLeft(Date.parse(ev.endsAt) - Date.now())}</span> pour en profiter</small></span>
    <button class="action-btn aa-btn" id="btn-go-event">Découvrir</button>`;
  card.classList.remove("hidden");
  card.querySelector("#btn-go-event").addEventListener("click", () => {
    eventSeenAll().card[ev.id] = true; save(); // consulté : la carte quittera l'accueil au retour
    showScreen("event");
  });
}

/* ═══════════════ FLÈCHE D'ATTENTION (décision du joueur, 2026-12-05) ═══════════════
   Quand un élément NOUVEAU et NON VU mérite l'attention plus bas
   dans l'accueil, une petite flèche fixe en bas de l'écran (rebond
   doux, cliquable) défile doucement jusqu'à lui. Elle s'éteint dès
   que l'élément a été vu (états watched/seen existants) ou qu'il
   n'existe plus. JAMAIS pour les éléments permanents (missions
   ordinaires, boutique, focus de la semaine…) ; le BILAN n'est PAS
   un déclencheur (son signal est le stand sur la place du village).
   Déclencheurs, PAR ORDRE DE PRIORITÉ (la flèche pointe le plus
   prioritaire) :
   (1) arrivée d'un nouveau Pokémon (readyArrivals non regardée) ;
   (2) arrivée d'un nouveau lieu (axe débloqué non encore visité) ;
   (3) événement ouvert (actif, NON consulté — voir note plus bas ;
       depuis l'épuration étendue du 2026-12-06, la consultation —
       intro regardée ou clic « Découvrir » — éteint aussi le (4),
       dont la cible est la même carte, disparue de l'accueil) ;
   (4) mission spéciale d'événement (active, pas encore aperçue) ;
   (5) scène prête (aparté / fête / visite / départ non regardé).
   RÈGLE DE VISIBILITÉ retenue : la flèche n'apparaît que si la
   cible n'est PAS déjà visible dans la fenêtre (son rectangle ne
   croise pas le viewport) ; elle se recalcule au rendu, au
   défilement et au redimensionnement. Le chevron suit la direction
   réelle (↓ cible en dessous, ↑ cible au-dessus — cas de la carte
   événement, remontée tout en haut par le chantier « événement
   remonté » : le déclencheur (3) ne sert donc que lorsque le joueur
   a défilé plus bas sans avoir lu l'intro, et la flèche le ramène
   en haut ; à l'arrivée sur l'accueil, la carte est visible et
   aucune flèche ne s'affiche pour elle).
   DÉTECTION « NOUVEAU LIEU » (déclencheur 2) — CÔTÉ CLIENT
   UNIQUEMENT, aucune écriture en base, aucun champ de P : les axes
   débloqués se lisent dans MJ.gauges (axisUnlocked) ; les lieux
   déjà visités vivent dans localStorage (« bp-lieux-vus-v1 »,
   liste d'axes). Au tout premier passage (clé absente), la liste
   est initialisée avec les axes DÉJÀ débloqués : ils comptent
   comme connus (pas de fausse nouveauté pour les lieux ouverts
   avant cette fonctionnalité). Ensuite, tout axe qui apparaît dans
   MJ.gauges sans être dans la liste est « nouveau » ; ouvrir son
   lieu (openLieu) l'ajoute à la liste et éteint la flèche.
   Même patron pour la mission spéciale (déclencheur 4) : les
   missions aperçues vivent dans localStorage
   (« bp-missions-speciales-vues-v1 ») ; ouvrir l'écran Événement
   marque la mission spéciale de l'événement actif comme aperçue.
   Sur l'accueil, la flèche « nouveau lieu » mène à l'écran Village ;
   sur l'écran Village, la même flèche reste affichée (sans règle
   de viewport : la cible est l'écran du lieu, pas encore ouvert)
   et son clic ouvre directement le lieu concerné. */
const LS_LIEUX_VUS_KEY = "bp-lieux-vus-v1";
const LS_MISSIONS_SPECIALES_VUES_KEY = "bp-missions-speciales-vues-v1";
/* Axe → lieu qui le porte (inverse de LIEU_POKEDEX_AXIS, hors
   « place » qui n'a pas d'écran de lieu). */
const AXIS_LIEU = { combat: "dojo", plante: "jardins", eau: "source", psy: "bibliotheque", electrik: "moulin", sol: "atelier", spectre: "chambre", normal: "salon", feu: "cuisine" };
const LIEU_AXIS = { dojo: "combat", jardins: "plante", source: "eau", bibliotheque: "psy", moulin: "electrik", atelier: "sol", chambre: "spectre", salon: "normal", cuisine: "feu" };
function lsStringSet(key) {
  try { const raw = localStorage.getItem(key); if (raw === null) return null; const a = JSON.parse(raw); return new Set(Array.isArray(a) ? a.filter(x => typeof x === "string") : []); }
  catch (e) { return null; }
}
function lsSaveSet(key, set) { try { localStorage.setItem(key, JSON.stringify([...set])); } catch (e) {} }
/* Axes dont le lieu est débloqué (jauge présente dans les données MJ). */
function lieuxDebloques() { return Object.keys(AXIS_LIEU).filter(a => axisUnlocked(a)); }
/* Lieux vus (axes) — initialise la base de référence au premier
   passage : les axes déjà débloqués comptent comme connus. */
function lieuxVus() {
  let s = lsStringSet(LS_LIEUX_VUS_KEY);
  if (s === null) { s = new Set(lieuxDebloques()); lsSaveSet(LS_LIEUX_VUS_KEY, s); }
  return s;
}
function nouveauLieuNonVu() {
  if (!MJ) return null;
  const vus = lieuxVus();
  const axis = lieuxDebloques().find(a => !vus.has(a));
  return axis ? { axis, lieuId: AXIS_LIEU[axis] } : null;
}
function marquerLieuVu(lieuId) {
  const axis = LIEU_AXIS[lieuId];
  if (!axis) return;
  const vus = lieuxVus();
  if (!vus.has(axis)) { vus.add(axis); lsSaveSet(LS_LIEUX_VUS_KEY, vus); }
}
function missionsSpecialesVues() {
  let s = lsStringSet(LS_MISSIONS_SPECIALES_VUES_KEY);
  if (s === null) { s = new Set(); lsSaveSet(LS_MISSIONS_SPECIALES_VUES_KEY, s); }
  return s;
}
function marquerMissionSpecialeVue(missionId) {
  if (!missionId) return;
  const s = missionsSpecialesVues();
  if (!s.has(missionId)) { s.add(missionId); lsSaveSet(LS_MISSIONS_SPECIALES_VUES_KEY, s); }
}
/* La mission spéciale de l'événement actif, pas encore aperçue et
   pas encore lancée — sinon null. */
function missionSpecialeNonVue() {
  const ev = currentEvent();
  if (!ev || eventPhase() !== "actif" || !ev.missionId) return null;
  const m = (MJ.missions || []).find(x => x && x.id === ev.missionId && x.eventMission);
  if (!m) return null;
  if (P.missions && P.missions[ev.missionId]) return null; // déjà lancée (ou terminée) : aperçue par définition
  if (missionsSpecialesVues().has(ev.missionId)) return null;
  return m;
}
/* Candidat le plus prioritaire pour l'écran d'ACCUEIL, ou null.
   Chaque candidat : { kind, label, targetEl|null, lieu? } — le
   candidat « lieu » n'a pas d'élément cible sur l'accueil (sa
   cible est l'écran Village). */
function attentionCandidateHome() {
  if (!P || !MJ) return null;
  // (1) Arrivée d'un nouveau Pokémon.
  if (arrivalPrete()) return { kind: "arrival", label: "Un nouvel habitant est arrivé!", targetEl: $("#home-arrival-card") };
  // (2) Nouveau lieu non visité.
  const nl = nouveauLieuNonVu();
  if (nl) return { kind: "lieu", label: "Un nouveau lieu t'attend!", lieu: nl };
  // (3) Événement ouvert, NON consulté (épuration 2026-12-06 :
  // dès la consultation, ce déclencheur et le suivant s'éteignent
  // — leur cible, la carte d'accueil, a disparu).
  const ev = currentEvent();
  if (ev && eventPhase() === "actif" && !eventConsulte(ev))
    return { kind: "event", label: "Un événement t'attend", targetEl: $("#home-event-banner") };
  // (4) Mission spéciale d'événement non aperçue (et événement
  // pas encore consulté : sinon la cible n'existe plus).
  if (missionSpecialeNonVue() && !(ev && eventConsulte(ev)))
    return { kind: "eventMission", label: "Une mission spéciale", targetEl: $("#home-event-banner") };
  // (5) Scène prête non regardée : aparté, fête, visite, départ, scène libre.
  if ((P.readyApartes || []).some(r => r && !r.watched)) return { kind: "scene", label: "Un aparté t'attend", targetEl: $("#home-aparte-card") };
  if (typeof fetePrete === "function" && fetePrete()) return { kind: "scene", label: "Une fête t'attend", targetEl: $("#home-fete-card") };
  if (typeof visitePrete === "function" && visitePrete()) return { kind: "scene", label: "Une visite surprise t'attend", targetEl: $("#home-visite-card") };
  if (typeof departurePrete === "function" && departurePrete()) return { kind: "scene", label: "Un départ t'attend", targetEl: $("#home-departure-card") };
  if (typeof sceneLibrePrete === "function" && sceneLibrePrete()) return { kind: "scene", label: "Une scène t'attend", targetEl: $("#home-scene-card") };
  return null;
}
let attentionCurrent = null; // candidat affiché : { screen, kind, label, targetEl?, lieu? }
/* La cible est-elle déjà visible dans la fenêtre ? (Un rectangle
   qui croise le viewport compte comme visible.) */
function attentionTargetVisible(el) {
  if (!el || el.classList.contains("hidden")) return false;
  const r = el.getBoundingClientRect();
  return r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
}
function updateAttentionArrow() {
  const btn = $("#attention-arrow");
  if (!btn) return;
  const homeVisible = !$("#screen-home").classList.contains("hidden");
  const villageVisible = !$("#screen-village").classList.contains("hidden");
  let cand = null;
  if (homeVisible) {
    cand = attentionCandidateHome();
    // Règle de visibilité : pas de flèche si la cible est déjà à
    // l'écran. Le candidat « lieu » n'a pas de cible sur l'accueil :
    // il reste affiché tant que le lieu n'a pas été visité.
    if (cand && cand.kind !== "lieu" && attentionTargetVisible(cand.targetEl)) cand = null;
  } else if (villageVisible) {
    const nl = (P && MJ) ? nouveauLieuNonVu() : null;
    if (nl) cand = { kind: "lieu", label: "Un nouveau lieu t'attend!", lieu: nl };
  }
  if (!cand) { attentionCurrent = null; btn.classList.add("hidden"); btn.innerHTML = ""; return; }
  let chev = "↓";
  if (cand.targetEl) { const r = cand.targetEl.getBoundingClientRect(); if (r.bottom <= 0) chev = "↑"; }
  attentionCurrent = { screen: homeVisible ? "home" : "village", ...cand };
  btn.innerHTML = `<span class="attention-arrow-label">${cand.label}</span><span class="attention-arrow-chev" aria-hidden="true">${chev}</span>`;
  btn.setAttribute("aria-label", `${cand.label} — aller à l'élément`);
  btn.classList.remove("hidden");
}
$("#attention-arrow").addEventListener("click", () => {
  const c = attentionCurrent;
  if (!c) return;
  if (c.kind === "lieu") {
    if (c.screen === "home") { showScreen("village"); return; } // l'accueil mène au Village ; la flèche y persiste jusqu'à l'ouverture du lieu
    if (c.lieu) openLieu(c.lieu.lieuId); // sur le Village : ouvrir le lieu (le marque vu, la flèche s'éteint)
    return;
  }
  if (c.targetEl) c.targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
});
/* Recalcul au défilement / redimensionnement (rAF, sans rafale). */
let attentionRafPending = false;
function attentionScheduleUpdate() {
  if (attentionRafPending) return;
  attentionRafPending = true;
  requestAnimationFrame(() => { attentionRafPending = false; updateAttentionArrow(); });
}
window.addEventListener("scroll", attentionScheduleUpdate, { passive: true });
window.addEventListener("resize", attentionScheduleUpdate);

/* Écran Événement : titre + compte à rebours, scène d'introduction
   (lecteur VN doré), carte de la mission spéciale (mécanique
   d'équipe partagée avec le tableau), et — après complétion — la
   scène de conclusion à bordure dorée. */
function renderEvent() {
  const box = $("#event-body");
  if (!box || !P) return;
  const ev = currentEvent();
  if (!ev) {
    box.innerHTML = `<div class="card"><h3>${icon("sun-stone")} Aucun événement en cours</h3><p class="card-note">Les événements naissent des paliers du village : quand l'un d'eux est atteint, un événement démarre le lendemain pour trois jours, avec sa mission spéciale et sa scène de conclusion. Le bandeau doré de l'accueil te préviendra.</p></div>`;
    return;
  }
  const phase = eventPhase();
  const scene = eventSceneFor(ev);
  const mission = ev.missionId ? MJ.missions.find(m => m.id === ev.missionId) : null;
  let html = `
    <div class="card event-head">
      <img class="okuba-deco" src="assets/okuba/okuba-18.png" alt="" aria-hidden="true">
      <span class="event-ribbon">★ Événement ★</span>
      <h3>${ev.title}</h3>
      ${phase === "actif" ? `<p class="event-count-line">${icon("hourglass")} Plus que <strong><span class="event-countdown" data-ends-at="${Date.parse(ev.endsAt)}">${fmtEventLeft(Date.parse(ev.endsAt) - Date.now())}</span></strong> avant la fin de l'événement — la mission spéciale t'attend ci-dessous.</p>` : ""}
      ${phase === "accompli" ? `<p class="event-count-line">${icon("check")} La mission spéciale est accomplie — le village s'en souviendra.</p>` : ""}
      ${phase === "expire" ? `<p class="event-count-line">L'événement est terminé — la fenêtre s'est refermée sans que la mission soit accomplie. Aucune punition : ce n'est que partie remise, le village continue de grandir.</p>` : ""}
    </div>`;
  if (Array.isArray(ev.intro) && ev.intro.length) {
    html += `<div class="card event-intro-card">
      <h3>${icon("book")} L'introduction</h3>
      <p class="card-note">La scène qui a ouvert l'événement, à lire ou relire.</p>
      <button class="action-btn" data-event-intro="1">${icon("curtains")} Lire l'introduction</button>
    </div>`;
  }
  if (phase === "accompli") {
    if (scene) {
      html += `<div class="card event-scene-card">
        <span class="event-ribbon">★ Scène de conclusion ★</span>
        <h3>« ${scene.title} »</h3>
        <p class="card-note">${scene.watched ? "Déjà lue — elle reste relisible ici et dans tes Archives (onglet Archives du village)." : "La conclusion de l'événement est arrivée !"}</p>
        <button class="action-btn event-read-btn" data-event-scene="${scene.id}">${icon("curtains")} Lire la scène de conclusion</button>
      </div>`;
    } else {
      html += `<div class="card"><h3>${icon("hourglass")} Scène de conclusion en préparation</h3><p class="card-note">Mission accomplie ! Le MJ écrit la scène de conclusion de son côté — elle apparaîtra ici, puis dans tes Archives.</p></div>`;
    }
  }
  /* Résolution préparée par le MJ (eventFinale) : relisible ici une
     fois l'événement terminé — c'est le chemin de relecture de la
     scène prioritaire affichée à la fin de l'événement. */
  const fin = eventFinaleAll()[ev.id];
  if (fin && fin.scene && phase !== "actif") {
    html += `<div class="card event-scene-card">
      <span class="event-ribbon">★ Résolution ★</span>
      <h3>« ${fin.scene.title || "La résolution"} »</h3>
      <p class="card-note">${eventSeenAll().finale[ev.id] ? "La scène qui a clos l'événement — à relire quand tu veux." : "La résolution de l'événement t'attend : elle s'affichera d'elle-même, ou lis-la ici."}</p>
      <button class="action-btn event-read-btn" data-event-finale="${ev.id}">${icon("curtains")} Lire la résolution</button>
    </div>`;
  }
  if (mission) {
    html += `<h3 class="event-section-title">${icon("poke-ball")} La mission spéciale</h3><div id="event-mission">${missionCardHTML(mission)}</div>`;
  } else if (phase === "actif") {
    html += `<div class="card"><h3>${icon("hourglass")} Mission spéciale en préparation</h3><p class="card-note">Le MJ prépare la mission de cet événement — elle apparaîtra ici très vite.</p></div>`;
  }
  box.innerHTML = html;
  const introBtn = box.querySelector("[data-event-intro]");
  if (introBtn) introBtn.addEventListener("click", () => playEventIntro());
  const sceneBtn = box.querySelector("[data-event-scene]");
  if (sceneBtn) sceneBtn.addEventListener("click", () => playEventScene(sceneBtn.dataset.eventScene));
  const finBtn = box.querySelector("[data-event-finale]");
  if (finBtn) finBtn.addEventListener("click", () => playEventFinale(finBtn.dataset.eventFinale));
  bindMissionCards(box.querySelector("#event-mission"));
  if (mission && missionState(mission).status === "dispo") refreshAssignUI(mission.id);
  fitMissionFigures(box);
}
/* Lecture des scènes d'événement : même plateau que les apartés,
   mais en MODE ÉVÉNEMENT (bordure dorée + bandeau « Événement »,
   voir setAparteEventMode). currentPlay distingue l'introduction
   (aucune comptabilité) de la scène de conclusion (marquée lue à la
   lecture complète, comme un aparté livré). */
function playEventIntro() {
  const ev = currentEvent();
  if (!ev || !Array.isArray(ev.intro) || !ev.intro.length) return;
  currentPlay = { kind: "event-intro", eventId: ev.id };
  setAparteEventMode(true);
  apPlayer.play([{ speaker: "narrateur", text: `Événement — « ${ev.title} »` }, ...sceneLines(ev.intro)], {});
}
/* Relecture manuelle de la résolution depuis l'écran Événement :
   lue jusqu'au bout, elle pose le même drapeau « vu » que
   l'affichage prioritaire (voir le onEnd du lecteur). */
function playEventFinale(eid) {
  const fin = eventFinaleAll()[eid];
  if (!fin || !fin.scene) return;
  currentPlay = { kind: "event-finale", eventId: eid };
  setAparteEventMode(true);
  const pair = scenePair(fin.scene);
  const sides = {}; if (pair) { sides[pair[0]] = "left"; sides[pair[1]] = "right"; }
  const lines = [{ speaker: "narrateur", text: `Événement — « ${fin.scene.title || "La résolution"} »` }, ...sceneLines(fin.scene)];
  if (fin.photo) { // photo de la finale en dernier panneau (lot Galerie)
    const phLine = scenePhotoLine(galleryPhotoById(fin.photo), fin.scene.title);
    if (phLine) lines.push(phLine);
  }
  apPlayer.play(lines, sides);
}

/* ═══════════════ SCÈNES D'ÉVÉNEMENT INMANQUABLES (demande du
   joueur, 2026-12-02) ═══════════════════════════════════════════
   Le joueur a adoré l'introduction de « La Fête de la Place » mais
   ne l'a pas trouvée tout de suite : les scènes d'événement
   s'affichent donc D'ELLES-MÊMES, une seule fois chacune.
   (1) INTRODUCTION : dès qu'un événement actif a une introduction
   non vue (drapeau P.eventSeen.intro), elle s'ouvre en modale
   PRIORITAIRE BLOQUANTE — au démarrage (après chargement + première
   synchro) et à chaque synchro ultérieure — avant tout accès au
   village ou à la Pointeuse, et sans bouton Fermer : elle se lit
   jusqu'au bout, le drapeau est posé à la fin.
   (2) RÉSOLUTION : le MJ prépare la fin PENDANT l'événement
   (P.eventFinale[eventId] = { outcome, scene, photo, preparedAt }) ;
   dès que l'événement n'est plus actif et que la finale n'est pas
   vue, elle s'affiche avec la même priorité, MÊME EN PLEINE SESSION :
   la modale recouvre l'écran en cours sans le détruire (en fermant,
   on retrouve exactement l'écran d'avant). La photo référencée
   (finale.photo) reste masquée dans la Galerie jusqu'à cette
   lecture (hiddenEventPhotoIds).
   PRIORITÉS ET REPORTS : la scène d'événement passe AVANT la pop-up
   d'histoire de mission — si celle-ci est ouverte quand une
   introduction devient due, elle se referme et ATTEND (sa marque
   « montrée » est retirée, elle reviendra après la scène). En
   revanche, un flux fragile ouvert (lecteur VN d'aparté ou
   d'ouverture, quiz, examen en cours, ouverture de booster — et,
   pour une finale, la pop-up d'histoire elle-même) DIFFÈRE la scène
   jusqu'à sa fermeture : checkEventScenes est retentée au ticker
   des missions (2 s), à chaque synchro et à la fin de chaque
   lecture VN — jamais différable par la simple navigation.
   Plusieurs scènes dues : une par une, dans l'ordre (introduction
   de l'événement courant d'abord, puis les finales de la plus
   ancienne à la plus récente). */
let eventAutoPlaying = false; // une scène prioritaire est en cours de lecture
function pendingEventScenes() {
  if (!P) return [];
  const seen = eventSeenAll();
  const out = [];
  const ev = currentEvent();
  // Introduction imposée UNIQUEMENT si l'événement est encore ACTIF
  // (phase effective) : la fenêtre fermée (expiré ou accompli),
  // l'introduction reste une relecture volontaire depuis l'écran
  // Événement — on n'impose pas l'ouverture d'un événement fini.
  if (ev && eventPhase() === "actif" && Array.isArray(ev.intro) && ev.intro.length && !seen.intro[ev.id]) {
    out.push({ type: "intro", eventId: ev.id, title: ev.title, lines: sceneLines(ev.intro), pair: scenePair(ev.intro) });
  }
  const finales = Object.entries(eventFinaleAll())
    .filter(([eid, f]) => f && f.scene && sceneLines(f.scene).length && !seen.finale[eid] && !eventStillActive(eid))
    .sort((a, b) => String((a[1] && a[1].preparedAt) || "").localeCompare(String((b[1] && b[1].preparedAt) || "")));
  for (const [eid, f] of finales) {
    out.push({ type: "finale", eventId: eid, title: f.scene.title || "La résolution", lines: sceneLines(f.scene), pair: scenePair(f.scene), outcome: f.outcome || null, photo: f.photo || null });
  }
  return out;
}
/* Un flux fragile est-il ouvert ? (includeMissionPopup : pour une
   FINALE, la pop-up d'histoire compte comme un flux fragile ; pour
   une INTRODUCTION, elle est préemptée, pas attendue.) */
function eventFragileOpen(includeMissionPopup) {
  const vis = s => { const el = $(s); return !!(el && !el.classList.contains("hidden")); };
  if (vis("#aparte-overlay") || vis("#vn-overlay") || vis("#quiz-overlay") || vis("#booster-overlay")) return true;
  if (typeof examRun !== "undefined" && examRun && !examRun.done) return true; // examen de la Bibliothèque en cours
  if (includeMissionPopup && vis("#mission-story-overlay")) return true;
  return false;
}
/* Préemption de la pop-up d'histoire de mission : on la referme
   SANS la considérer comme montrée — la marque posée à son
   ouverture est retirée et la mission repart en tête de file ;
   elle reviendra dès que la scène d'événement sera terminée
   (checkMissionStoryPopups, rappelée à la fin de la lecture). */
function preemptMissionStoryPopup() {
  const ov = $("#mission-story-overlay");
  if (!ov || ov.classList.contains("hidden") || !missionStoryShownMid) return;
  const mid = missionStoryShownMid;
  const wasQueued = mid === missionStoryCurrent;
  ov.classList.add("hidden");
  missionStoryShownMid = null;
  if (wasQueued) {
    missionStoryCurrent = null;
    const i = P.missionStorySeen.indexOf(mid);
    if (i >= 0) P.missionStorySeen.splice(i, 1);
    if (!missionStoryQueue.includes(mid)) missionStoryQueue.unshift(mid);
    save();
  }
}
function playEventAuto(item) {
  eventAutoPlaying = true;
  currentPlay = { kind: item.type === "intro" ? "event-auto-intro" : "event-auto-finale", eventId: item.eventId };
  setAparteEventMode(true);
  $("#aparte-overlay").classList.add("event-priority"); // au-dessus de tout + bouton Fermer masqué (CSS) : la scène se lit jusqu'au bout
  const sides = {}; if (item.pair) { sides[item.pair[0]] = "left"; sides[item.pair[1]] = "right"; }
  const lines = [{ speaker: "narrateur", text: `Événement — « ${item.title} »` }, ...item.lines];
  /* Photo de la finale (lot Galerie) : révélée EN DERNIER PANNEAU
     de la lecture prioritaire — c'est le moment de la révélation,
     la Galerie la démasque ensuite (drapeau « vu » posé en onEnd). */
  if (item.type === "finale" && item.photo) {
    const phLine = scenePhotoLine(galleryPhotoById(item.photo), item.title);
    if (phLine) lines.push(phLine);
  }
  apPlayer.play(lines, sides);
}
function checkEventScenes() {
  if (!P || !MJ || eventAutoPlaying) return;
  const pend = pendingEventScenes();
  if (!pend.length) return;
  const first = pend[0]; // une par une, dans l'ordre
  if (first.type === "intro") {
    preemptMissionStoryPopup(); // la scène d'événement passe d'abord, la pop-up attend
    if (eventFragileOpen(false)) return; // différée : retentée au ticker et aux synchros
  } else if (eventFragileOpen(true)) return; // finale : différée jusqu'à la fermeture du flux fragile
  playEventAuto(first);
}
function playEventScene(id) {
  const scene = eventScenesAll().find(s => s.id === id);
  if (!scene) return;
  currentPlay = { kind: "event-scene", sceneId: id };
  setAparteEventMode(true);
  const pair = scenePair(scene.script);
  const sides = {}; if (pair) { sides[pair[0]] = "left"; sides[pair[1]] = "right"; }
  const lines = [{ speaker: "narrateur", text: `Événement — « ${scene.title} »` }, ...sceneLines(scene.script)];
  const phLine = linkedScenePhotoLine(scene); // générique : photo liée éventuelle, en dernier panneau
  if (phLine) lines.push(phLine);
  apPlayer.play(lines, sides);
}

/* ═══════════════ EXAMEN JLPT DE LA BIBLIOTHÈQUE (2026-12-01) ═══════════════
   Spécification validée par le joueur : à la Bibliothèque, un examen
   type JLPT N2 en QCM (une vingtaine de questions sur les notions
   déjà révisées), UNE fois par journée de jeu, renouvelé chaque jour.
   Le MJ rédige l'examen et l'écrit dans l'état partagé
   (`P.exam = { gameDate, title?, questions: [{ q, choices: [4],
   answer, notion }] }`, gameDate = journée de jeu, frontière 04:00) —
   l'appli ne génère AUCUNE question. Déroulé : une question à la
   fois, 4 choix cliquables, progression affichée, AUCUNE correction
   pendant l'épreuve. À la fin : correction LOCALE instantanée (note
   globale + corrigé question par question), puis remontée du
   résultat au MJ — (1) un input `examen_bibliotheque` (kind) via
   logInput, (2) une entrée dans `P.examResults` (une par journée).
   C'est le guetteur MJ qui, en lisant le résultat, valide le
   pointage Psy du jour : côté appli, rien de plus. Si l'examen du
   jour est absent ou d'une autre journée : état d'attente propre.
   Un résultat existe déjà pour aujourd'hui → l'écran montre le
   résultat (relisible en détail tant que l'examen du jour est là),
   jamais de second passage. */
let examRun = null; // brouillon de session { idx, answers: [], done, score } — rien n'est écrit avant la fin
/* Repliement des résultats à la Bibliothèque (demande du joueur,
   2026-12-02) : quand l'examen du jour est TERMINÉ, le corrigé
   question par question occupe toute la page. Les états « clos »
   (examen terminé, résultats passés) s'affichent donc REPLIÉS par
   défaut — résumé visible, détail dans le DOM mais masqué, rouvert
   en un toucher (chevron ▸/▾). États d'AFFICHAGE locaux : variables
   de session seulement, aucune écriture en base, aucun input.
   Remis au défaut (replié) à chaque arrivée sur l'écran du lieu ;
   finishExam déplie le corrigé qui vient d'être produit. */
let examFoldOpen = false; // corrigé de l'examen du jour déplié ?
let examHistOpen = false; // « Résultats passés » dépliés ?
const examToday = () => (P && P.exam && P.exam.gameDate === todayStr() && Array.isArray(P.exam.questions) && P.exam.questions.length) ? P.exam : null;
const examResultFor = d => ((P && P.examResults) || []).find(e => e && e.gameDate === d) || null;
function fmtGameDateFr(dstr) {
  const p = String(dstr || "").split("-").map(Number);
  if (p.length !== 3 || !p[0] || !MOIS_FR[p[1] - 1]) return dstr || "";
  return `${p[2]} ${MOIS_FR[p[1] - 1]} ${p[0]}`;
}
function examCorrectionRows(ex, answers) {
  return ex.questions.map((q, i) => {
    const mine = answers ? answers[i] : undefined;
    const ok = mine === q.answer;
    return `<div class="exam-review ${ok ? "ok" : "ko"}">
      <p class="exam-review-q"><span class="exam-review-mark">${ok ? "✓" : "✗"}</span> ${questionReviewLabel(q)} <span class="exam-notion">${q.notion || ""}</span></p>
      ${ok
        ? `<p class="exam-review-a">Bonne réponse : <strong>${q.choices[q.answer]}</strong></p>`
        : `<p class="exam-review-a mine">Ta réponse : <strong>${typeof mine === "number" && q.choices[mine] !== undefined ? q.choices[mine] : "—"}</strong></p>
           <p class="exam-review-a good">Bonne réponse : <strong>${q.choices[q.answer]}</strong></p>`}
    </div>`;
  }).join("");
}
/* Carte de résultat REPLIABLE : un en-tête cliquable (chevron
   ▸ fermé / ▾ ouvert) porte la ligne de résumé — toujours visible —
   et le détail vit dans `.exam-fold-body`, présent dans le DOM mais
   masqué (`hidden`) quand la carte est repliée. Un toucher sur
   l'en-tête bascule `examFoldOpen` et re-rend la section. */
function examFoldCardHTML(summaryHTML, subHTML, bodyHTML, open) {
  return `<div class="lieu-action-card exam-card exam-foldable">
    <button type="button" class="exam-fold-head" data-exam-fold aria-expanded="${open ? "true" : "false"}">
      <span class="exam-fold-chev" aria-hidden="true">${open ? "▾" : "▸"}</span>
      <span class="exam-fold-text"><span class="exam-score">${summaryHTML}</span>${subHTML ? `<span class="exam-fold-sub">${subHTML}</span>` : ""}</span>
    </button>
    <div class="exam-fold-body"${open ? "" : " hidden"}>${bodyHTML}</div>
  </div>`;
}
function examHistoryHTML(excludeDate) {
  const list = ((P && P.examResults) || []).filter(e => e && e.gameDate && e.gameDate !== excludeDate)
    .slice().sort((a, b) => (a.gameDate < b.gameDate ? 1 : -1));
  if (!list.length) return "";
  return `<div class="exam-history">
    <button type="button" class="exam-hist-head" data-exam-hist-fold aria-expanded="${examHistOpen ? "true" : "false"}">
      <span class="exam-fold-chev" aria-hidden="true">${examHistOpen ? "▾" : "▸"}</span>
      <span class="exam-h4">${icon("clipboard")} Résultats passés</span>
      <span class="exam-hist-count">${list.length} résultat${list.length > 1 ? "s" : ""}</span>
    </button>
    <div class="exam-hist-body"${examHistOpen ? "" : " hidden"}>
    ${list.map(e => `<div class="exam-hist-row"><span class="exam-hist-date">${fmtGameDateFr(e.gameDate)}</span><strong>${e.score}/${e.total}</strong>${e.missed && e.missed.length ? `<span class="exam-hist-missed">À retravailler : ${e.missed.join(" · ")}</span>` : ""}</div>`).join("")}
    </div>
  </div>`;
}
/* ── Icône de la carte testée, pendant les questions (demande du
   joueur, 2026-12-02) ─────────────────────────────────────────────
   Les questions que le MJ génère portent un champ `cardId` (l'id de
   la carte du catalogue `game_state.data.cardCatalogue` depuis
   laquelle la question est construite). Pendant l'épreuve — examen
   de la Bibliothèque ET quiz d'Okuba — on affiche à côté de
   l'énoncé l'image de la carte : le sprite officiel du Pokémon
   (même source que le classeur : `${SPR}/<dex>.png`), ou le
   portrait du PNJ pour une carte keigo (`assets/<npc.img>`, même
   source que les cartes). C'est un repère visuel de la carte, PAS
   un indice de plus : la `notion` reste masquée pendant les
   questions (règle anti-fuite, voir renderExam / renderQuiz).
   Replis, tous silencieux et sans trou visuel : pas de `cardId`
   (questions déjà en stock), catalogue absent, carte introuvable,
   carte sans image → chaîne vide, et les vues retombent sur leur
   mise en page historique exacte. Image en échec de chargement →
   `onerror` la retire (jamais d'icône cassée). Le corrigé de
   l'examen n'affiche PAS l'icône : la notion y est déjà visible,
   ce serait redondant. */
/* ── Question = LA CARTE elle-même (modes à masquage, 2026-12-02) ──
   Nouveau format de question { cardId, dir, choices, answer, notion,
   sentence? } : l'énoncé n'est plus un texte mais la carte du
   catalogue rendue au gabarit V4, la partie testée FLOUTÉE en CSS :
   « sens » → recto seul ; « lecture » → recto, lecture floutée (le
   verso, dont l'exemple annoté trahirait la lecture, n'est pas
   montré) ; « mot » → verso, notion + lecture floutées dans le
   bandeau et exemple flouté (il contient le mot), sens visible ;
   « kanji » → recto (notion floutée, lecture visible) + verso
   (notion et exemple floutés, sens visible) ; « phrase » → la phrase
   d'exemple (champ sentence, trou déjà placé par le MJ : les suites
   de ＿/□/▢ deviennent la pastille du trou) affichée en grand + la
   carte avec notion ET lecture floutées, sans traduction FR.
   Repli strict : sans cardId/dir valides ou carte introuvable,
   chaîne vide — les appelants retombent sur le rendu textuel
   historique (l'examen du jour et le quizPool actuels, ancien
   format, fonctionnent donc à l'identique). */
const Q_DIR_LABEL = {
  sens: "Que signifie cette carte ?",
  lecture: "Quelle est la lecture de la notion de cette carte ?",
  mot: "Quel mot se cache derrière ce sens ?",
  kanji: "Quelle notion correspond à cette lecture et à ce sens ?",
  phrase: "Complète la phrase : que manque-t-il à la place du trou ?",
  compose: "Quel kanji complète ce composé ?",
  ecriture: "Quelle est la bonne écriture de ce mot ?",
  lecturemot: "Quelle est la lecture de ce composé ?",
  voisins: "Quel kanji correspond à ce sens et à cette lecture ?"
};
const Q_DIR_SHORT = { sens: "sens", lecture: "lecture", mot: "mot depuis le sens", kanji: "kanji / forme", phrase: "phrase à trou", compose: "composé à compléter", ecriture: "bonne écriture", lecturemot: "lecture en contexte", voisins: "kanji voisins" };
/* NOUVELLES DIRECTIONS KANJI (2026-12-03, validées par le joueur) —
   « compose », « ecriture », « lecturemot », « voisins » : l'énoncé
   est porté par le champ `q` construit par le MJ (composé à trou,
   mot en kana, composé entier, sens + lecture), rendu en mode
   « énoncé libre » (le q en grand + les choix), au même contrat QCM
   { cardId, dir, q, choices[4], answer, notion }. Anti-fuite propre
   à chaque direction : voir les règles du générateur (le kanji
   réponse n'apparaît jamais dans q pour compose/voisins, la forme
   correcte n'apparaît pas dans q pour ecriture). */
const Q_FREE_DIRS = ["compose", "ecriture", "lecturemot", "voisins"];
/* ANTI-FUITE LECTURE == NOTION (signalement du joueur, 2026-12-06 :
   « Encore une fois la réponse est dans la question ») — pour les
   cartes de grammaire, la « lecture » d'un motif EST le motif
   (reading == title, ex. 〜にしたがって), et quelques cartes de
   vocabulaire sont dans le même cas (36 cartes du set 1). Pour ces
   cartes, toute lecture AFFICHÉE dans une question affiche en fait
   la réponse : dir « kanji » doit donc flouter aussi la lecture,
   et dir « lecture » leur est inapplicable. */
function bcReadingRevealsNotion(card) {
  if (!card) return false;
  const t = String(card.title || "").trim(), r = String(card.reading || "").trim();
  return !!t && !!r && (r === t || r.includes(t));
}
/* FILET « CHOIX EN DOUBLE » (plan validé par le joueur le 2026-12-24
   après la question 譲歩 s2-200 aux choix dupliqués, feu vert
   d'application le 2026-12-29) : au rendu — quiz d'Okuba ET examen —
   les leurres en double sont retirés de la question, en préservant
   la bonne réponse : son texte ne subsiste qu'à SON index, les
   copies ailleurs sont retirées, les autres doublons gardent leur
   première occurrence, et l'index de la réponse est recalculé.
   La question est nettoyée EN PLACE (même objet que celui du pool
   ou de l'examen : consommation, clé anti-résurrection et corrigé
   restent cohérents). Le contrôle à la génération (validateur
   mécanique bloquant, 2026-12-29) reste la première ligne de
   défense ; ceci est le filet pour les copies locales anciennes. */
function dedupeQuestionChoices(q) {
  if (!q || !Array.isArray(q.choices) || q.choices.length < 2) return q;
  if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= q.choices.length) return q;
  const answerText = String(q.choices[q.answer] == null ? "" : q.choices[q.answer]).trim();
  const seen = new Set();
  const choices = [];
  let answer = -1;
  q.choices.forEach((c, i) => {
    const key = String(c == null ? "" : c).trim();
    if (i === q.answer) { answer = choices.length; choices.push(c); seen.add(key); return; }
    if (key === answerText) return; // copie de la bonne réponse : retirée
    if (seen.has(key)) return;      // leurre en double : retiré
    seen.add(key);
    choices.push(c);
  });
  if (answer < 0 || choices.length === q.choices.length) return q;
  q.choices = choices;
  q.answer = answer;
  return q;
}
function cardQuestionHTML(q) {
  if (!q || !q.cardId || !q.dir) return "";
  if (Q_FREE_DIRS.includes(q.dir)) {
    if (!q.q) return "";
    return `<div class="q-card-wrap"><div class="q-sentence">${bcEsc(q.q)}</div></div><p class="q-dir-label">${Q_DIR_LABEL[q.dir]}</p>`;
  }
  const card = bcCardById(q.cardId);
  if (!card) return "";
  /* FILET « PHRASE SANS PHRASE » (signalements du joueur, 2026-12-05
     et 2026-12-22) : une question dir « phrase » SANS champ sentence
     (défaut de génération : l'intitulé promet une phrase qui n'existe
     pas dans les données) ne doit JAMAIS s'afficher cassée — avant ce
     filet, cardQuestionHTML rendait "" et l'appelant retombait sur
     l'intitulé seul, sans notion ni phrase : question injouable.
     Désormais, elle est DÉGRADÉE en question « sens » (recto de la
     carte visible, choix de sens inchangés) : toujours jouable,
     jamais un écran impossible. Le contrôle à la génération reste
     la première ligne de défense ; ceci est le filet côté appli,
     valable pour l'examen ET le quiz (même fonction de rendu). */
  const effDir = (q.dir === "phrase" && !q.sentence) ? "sens" : q.dir;
  let faces = "";
  if (effDir === "sens") faces = `<div class="q-face">${cardRectoHTML(card)}</div>`;
  else if (effDir === "lecture") {
    /* Carte « lecture == notion » (grammaire) : la direction est
       inapplicable — la notion affichée donnerait la lecture, qui
       EST la réponse. "" → les appelants (renderExam, renderQuiz)
       retombent sur l'énoncé textuel historique `q`, générique
       (« Quelle est la lecture de cette notion ? »), qui ne contient
       pas la réponse. Filet côté appli ; la génération est interdite
       en amont (règles du générateur, point du 2026-12-06). */
    if (bcReadingRevealsNotion(card)) return "";
    faces = `<div class="q-face">${cardRectoHTML(card, { blurReading: true })}</div>`;
  }
  else if (effDir === "mot") faces = `<div class="q-face">${cardVersoHTML(card, { blurNotion: true, blurReading: true, blurExemple: true })}</div>`;
  else if (effDir === "kanji") {
    /* La lecture fait partie de l'énoncé prévu (visible des deux
       faces) — SAUF si elle révèle la notion (lecture == notion,
       grammaire) : elle est alors floutée AUSSI, recto et verso,
       et la question reste jouable par le sens visible. */
    const blurR = bcReadingRevealsNotion(card);
    faces = `<div class="q-face">${cardRectoHTML(card, { blurNotion: true, blurReading: blurR })}</div><div class="q-face">${cardVersoHTML(card, { blurNotion: true, blurReading: blurR, blurExemple: true })}</div>`;
  }
  else if (effDir === "phrase") {
    if (!q.sentence) return "";
    const sentence = String(q.sentence).replace(/＿+|□+|▢+/g, `<span class="q-blank">？？？</span>`);
    faces = `<div class="q-sentence">${sentence}</div><div class="q-face">${cardRectoHTML(card, { blurNotion: true, blurReading: true })}</div>`;
  } else return "";
  return `<div class="q-card-wrap">${faces}</div><p class="q-dir-label">${Q_DIR_LABEL[effDir]}</p>`;
}
/* Libellé d'une question dans le CORRIGÉ (la notion y est visible,
   c'est pédagogique) : texte historique pour l'ancien format,
   « 🃏 notion (lecture) — direction » pour le format carte. */
function questionReviewLabel(q) {
  if (q && q.cardId && q.dir) {
    const card = bcCardById(q.cardId);
    const t = card ? `${bcEsc(card.title)}${card.reading ? ` (${bcEsc(card.reading)})` : ""}` : bcEsc(q.notion || "Carte");
    return `🃏 ${t} — ${Q_DIR_SHORT[q.dir] || "carte"}`;
  }
  return q ? q.q : "";
}
function questionCardIconHTML(q) {
  if (!q || !q.cardId) return "";
  const card = bcCardById(q.cardId);
  if (!card) return "";
  if (card.npc) {
    if (card.npc.img) return `<img class="q-card-icon npc" src="assets/${bcEsc(card.npc.img)}" alt="" onerror="this.remove()">`;
    const initial = bcEsc((card.npc.name || "?").trim().charAt(0) || "?");
    return `<span class="q-card-icon q-card-icon-initial" aria-hidden="true">${initial}</span>`;
  }
  if (card.poke && card.poke.dex) return `<img class="q-card-icon" src="${SPR}/${card.poke.dex}.png" alt="" onerror="this.remove()">`;
  return "";
}
function renderExam() {
  const slot = $("#exam-slot");
  if (!slot || !P) return;
  const today = todayStr();
  const result = examResultFor(today);
  const ex = examToday();
  let html = "";
  if (examRun && examRun.done && ex) {
    // Juste après la dernière réponse : le corrigé complet, calculé en
    // local — déplié par finishExam (c'est le moment de le lire), puis
    // repliable en un toucher comme l'état « déjà passé ».
    const total = ex.questions.length;
    html = examFoldCardHTML(
      `${icon("check")} Examen du jour terminé : <strong>${examRun.score}/${total}</strong>${total ? ` (${Math.round(examRun.score / total * 100)} %)` : ""}`,
      "Résultat transmis — ton étude du jour est comptée.",
      `<div class="exam-reviews">${examCorrectionRows(ex, examRun.answers)}</div>`,
      examFoldOpen);
    if (Array.isArray(examRun.newMastered) && examRun.newMastered.length) {
      html += `<div class="exam-mastery"><p class="exam-mastery-title">🌟 Nouvelles maîtrises</p>${examRun.newMastered.map(m => `<p class="exam-mastery-line"><span class="mastery-star-inline">★</span> ${m.title || "Carte"} — ${m.regained ? "Maîtrise retrouvée !" : "Carte maîtrisée !"}</p>`).join("")}</div>`;
    }
  } else if (result) {
    // Déjà passé aujourd'hui : résultat relisible, pas de second
    // passage — REPLIÉ par défaut (résumé + chevron), le corrigé
    // complet reste dans le DOM, à un toucher.
    const detail = ex && Array.isArray(result.answers)
      ? `<div class="exam-reviews">${examCorrectionRows(ex, result.answers)}</div>`
      : (result.missed && result.missed.length
        ? `<p class="exam-note">Notions à retravailler : ${result.missed.join(" · ")}</p>`
        : `<p class="exam-note">Le corrigé détaillé n'est plus disponible pour cet examen.</p>`);
    html = examFoldCardHTML(
      `${icon("check")} Examen du jour terminé : <strong>${result.score}/${result.total}</strong>${result.total ? ` (${Math.round(result.score / result.total * 100)} %)` : ""}`,
      "Résultat transmis — ton étude du jour est comptée. Un seul examen par journée : le prochain arrive demain.",
      detail,
      examFoldOpen);
  } else if (!ex) {
    html = `<div class="lieu-action-card exam-card">
      <p>${icon("hourglass")} <strong>L'examen du jour n'est pas encore arrivé</strong> — reviens un peu plus tard.</p>
      <p class="exam-note">Le MJ prépare un nouvel examen chaque journée, sur les notions déjà révisées ensemble.</p>
    </div>`;
  } else if (examRun) {
    /* Épreuve en cours : elle se déroule dans la SALLE DE CLASSE
       (demande du joueur, 2027-01-02 — voir renderExamClassroom) ;
       la modale ne montre plus ni question ni image, juste le
       moyen d'y retourner. Avant cette refonte, la question
       affichait la carte et son illustration de Pokémon — « ça
       aide trop ». Le corrigé, lui, garde les cartes : il arrive
       après l'épreuve et il est pédagogique. */
    const n = ex.questions.length;
    html = `<div class="lieu-action-card exam-card">
      <p>🏫 <strong>Examen en cours</strong> — question ${Math.min(examRun.idx + 1, n)}/${n}. L'épreuve se passe dans la salle de classe, sous l'œil du surveillant du jour.</p>
      <p class="exam-note">Pas de correction en cours de route : le corrigé complet arrive à la fin.</p>
      <button class="action-btn" id="exam-resume-btn">Retourner dans la salle</button>
    </div>`;
  } else {
    html = `<div class="lieu-action-card exam-card">
      <p>${icon("book")} <strong>${ex.title || "Examen du jour — JLPT N2"}</strong></p>
      <p class="exam-note">${ex.questions.length} questions, une par une, sur les notions déjà révisées. Le terminer compte ton étude du jour.</p>
      <button class="action-btn" id="exam-start-btn">Passer l'examen</button>
    </div>`;
  }
  html += examHistoryHTML(today);
  slot.innerHTML = html;
  const start = slot.querySelector("#exam-start-btn");
  if (start) start.addEventListener("click", () => { if (ex && Array.isArray(ex.questions)) ex.questions.forEach(dedupeQuestionChoices); examFoldOpen = false; examClassroomDismissed = false; examRun = { idx: 0, answers: [], done: false, score: 0, phase: "intro" }; Object.assign(examRun, examOkubaSetup(ex && Array.isArray(ex.questions) ? ex.questions.length : 0)); renderExam(); });
  const resume = slot.querySelector("#exam-resume-btn");
  if (resume) resume.addEventListener("click", () => { examClassroomDismissed = false; renderExamClassroom(); });
  renderExamClassroom();
  slot.querySelectorAll(".exam-choice").forEach(b => b.addEventListener("click", () => examAnswer(+b.dataset.idx)));
  const foldBtn = slot.querySelector("[data-exam-fold]");
  if (foldBtn) foldBtn.addEventListener("click", () => { examFoldOpen = !examFoldOpen; renderExam(); });
  const histBtn = slot.querySelector("[data-exam-hist-fold]");
  if (histBtn) histBtn.addEventListener("click", () => { examHistOpen = !examHistOpen; renderExam(); });
}
function examAnswer(idx) {
  const ex = examToday();
  if (!ex || !examRun || examRun.done) return;
  examRun.answers[examRun.idx] = idx;
  examRun.idx++;
  if (examRun.idx >= ex.questions.length) {
    // Dernière réponse : la salle ne se ferme PAS tout de suite —
    // phase « fin » (sprite de conclusion d'Okuba + pancarte), le
    // bouton « Voir les résultats » déclenchera finishExam.
    examRun.phase = "fin";
    renderExam();
  }
  else renderExam();
}
function finishExam(ex) {
  if (!examRun || examRun.done) return; // une seule complétion, un seul envoi
  examRun.done = true;
  const answers = examRun.answers.slice();
  let score = 0;
  const missed = [];
  ex.questions.forEach((q, i) => { if (answers[i] === q.answer) score++; else missed.push(q.notion || ""); });
  // Maîtrise par carte (2026-12-02) : chaque réponse à une question
  // au format carte alimente les stats de sa carte (direction = q.dir).
  ex.questions.forEach((q, i) => { if (q && q.cardId) recordCardResult(q.cardId, answers[i] === q.answer, q.dir || "sens"); });
  // Nouvelles maîtrises gagnées pendant cet examen (2026-12-04) :
  // affichées sur l'écran de résultat par renderExam.
  examRun.newMastered = drainMasteryFX().map(e => ({ title: cardTitleOf(e.cardId), regained: e.regained }));
  examRun.score = score;
  const entry = { gameDate: todayStr(), score, total: ex.questions.length, missed, answers, at: new Date().toISOString() };
  if (!Array.isArray(P.examResults)) P.examResults = [];
  const ix = P.examResults.findIndex(e => e && e.gameDate === entry.gameDate);
  if (ix >= 0) P.examResults[ix] = entry; else P.examResults.push(entry);
  logInput("examen_bibliotheque", { gameDate: entry.gameDate, score, total: entry.total, missed, answers });
  save(); // pousse player_state via la file et le débounce habituels (gardes mjRevision inchangées)
  renderSaisieLocks(); // l'examen compte l'étude du jour : la carte Japonais de la Pointeuse se verrouille aussitôt
  examFoldOpen = true; // le corrigé qui vient d'être produit s'affiche déplié ; il se replie ensuite en un toucher / à la prochaine visite
  renderExam();
  toast(`📚 Examen terminé : ${score}/${entry.total} — résultat transmis, ton étude du jour est comptée.`);
}

/* ── SALLE DE CLASSE DE L'EXAMEN (demande du joueur, 2027-01-02
   au soir) ────────────────────────────────────────────────────
   « Lors des examens, j'aimerais que les images des pokémons ne
   soient plus visibles, ça aide trop. Et aussi que ça se passe
   sur un écran à part en mode salle de classe avec Okuba qui pose
   les questions et un de ses pokémons en surveillants » — précisé
   ensuite : PLUSIEURS surveillants, « un différent par jour », et
   un fond qui change selon l'heure du test (jour / nuit).
   Mise en œuvre :
   - Écran plein écran #exam-classroom-overlay : fond de classe
     (assets/examen/salle-classe.webp le jour, …-nuit.webp — par
     ÉTALONNAGE de la même image, jamais régénérée — dès le
     crépuscule, mêmes seuils que l'ambiance du village).
   - Okuba (sprite VN classique, neutre) pose chaque question
     dans la boîte de dialogue DS ; les choix sont des boutons
     posés sur la scène.
   - Le SURVEILLANT DU JOUR est déterministe : rang du jour
     (UTC) modulo le nombre de surveillants — il change donc
     chaque jour et les couvre tous en rotation.
   - AUCUNE image de Pokémon ni de carte dans la salle :
     l'énoncé est reconstruit en TEXTE SEUL par examPromptText,
     qui ne reprend que les informations que la face de carte
     masquée laissait déjà visibles (jamais la réponse). */
const EXAM_SUPERVISORS = [
  { id: "hypnomade", name: "Hypnomade", guest: false },
  { id: "mackogneur", name: "Mackogneur", guest: false },
  { id: "kadabra", name: "Kadabra", guest: false },
  { id: "colossinge", name: "Colossinge", guest: false },
  /* Examinateurs INVITÉS du « Protocole des Examens Officiels »
     (extension surprise du joueur, 2027-01-02) : des Pokémon de
     types HORS des axes du village, de passage pour l'épreuve.
     Leur identité ne se découvre qu'en jeu, au fil des jours. */
  { id: "nidoking", name: "Nidoking", guest: true },
  { id: "drapion", name: "Drapion", guest: true },
  { id: "oniglali", name: "Oniglali", guest: true },
  { id: "regice", name: "Regice", guest: true },
  { id: "regirock", name: "Regirock", guest: true },
  { id: "tyranocif", name: "Tyranocif", guest: true },
  { id: "registeel", name: "Registeel", guest: true },
  { id: "cizayox", name: "Cizayox", guest: true },
  { id: "drattak", name: "Drattak", guest: true },
  { id: "carchacrok", name: "Carchacrok", guest: true },
  { id: "corboss", name: "Corboss", guest: true },
  { id: "darkrai", name: "Darkrai", guest: true },
  { id: "yanmega", name: "Yanméga", guest: true },
  { id: "groudon", name: "Groudon", guest: true },
  { id: "ptera", name: "Ptéra", guest: true }
];
let examClassroomDismissed = false; // « Quitter » la salle : l'épreuve reste en cours, la modale propose d'y retourner
/* Sprites d'Okuba dans la salle (demande du joueur, 2027-01-02) :
   13 tenues — 4 sérieuses (livres de japonais, copies, dictionnaire…)
   et 9 « sexy » rares — chacune déclinée en 4 POSES. Au démarrage
   d'un examen, examOkubaSetup tire : le SET (20 % de chances pour
   un set sexy, sinon un set sérieux — le sprite VN classique neutre
   reste dans le pool sérieux), UNE pose « rare » (1..4) et l'index
   de question où elle apparaîtra — une seule fois dans tout
   l'examen ; les 3 autres poses alternent sur les autres questions,
   sans répétition immédiate. La pose change donc à chaque question.
   Repli si un fichier de pose manque : pose 1 du set, puis le
   classique neutre (onerror dans renderExamClassroom). */
const EXAM_OKUBA_SERIEUX = [1, 2, 3, 4].map(i => `assets/examen/okuba-serieux-${i}`);
const EXAM_OKUBA_SEXY = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => `assets/examen/okuba-sexy-${i}`);
const EXAM_OKUBA_NEUTRE = "assets/okuba-vn-classique/okuba-vn-classique-neutre";
function examOkubaSetup(nq) {
  let base, neutre = false;
  if (Math.random() < 0.20) {
    base = EXAM_OKUBA_SEXY[Math.floor(Math.random() * EXAM_OKUBA_SEXY.length)];
  } else {
    const pool = EXAM_OKUBA_SERIEUX.concat([EXAM_OKUBA_NEUTRE]);
    base = pool[Math.floor(Math.random() * pool.length)];
    neutre = base === EXAM_OKUBA_NEUTRE;
  }
  const rarePose = 1 + Math.floor(Math.random() * 4);
  const rareAt = nq > 0 ? Math.floor(Math.random() * nq) : -1;
  const others = [1, 2, 3, 4].filter(p => p !== rarePose);
  const seq = [];
  let k = Math.floor(Math.random() * others.length);
  for (let i = 0; i < nq; i++) {
    if (i === rareAt) { seq.push(rarePose); continue; }
    let p = others[k % others.length];
    if (seq.length && p === seq[seq.length - 1]) { k++; p = others[k % others.length]; }
    seq.push(p); k++;
  }
  return { okubaSet: base, okubaNeutre: neutre, okubaRarePose: rarePose, okubaRareAt: rareAt, okubaPoseSeq: seq };
}
function examOkubaSrc(pose) {
  if (!examRun || !examRun.okubaSet) return EXAM_OKUBA_NEUTRE + ".webp";
  if (examRun.okubaNeutre) return examRun.okubaSet + ".webp";
  return `${examRun.okubaSet}-p${pose}.webp`;
}
/* Sprite de CONCLUSION du set (Okuba tenant une pancarte « fin du
   test ») : affiché en phase « fin », après la dernière question et
   avant les résultats. Repli : pose 1 du set, puis neutre. */
function examOkubaFinSrc() {
  if (!examRun || !examRun.okubaSet || examRun.okubaNeutre) return EXAM_OKUBA_NEUTRE + ".webp";
  return `${examRun.okubaSet}-fin.webp`;
}
function examSupervisorToday() {
  const parts = todayStr().split("-").map(Number);
  const dayNo = Math.floor(Date.UTC(parts[0], parts[1] - 1, parts[2]) / 86400000);
  return EXAM_SUPERVISORS[dayNo % EXAM_SUPERVISORS.length];
}
function examClassroomBg() {
  return ambianceForHour(tokyoHourNow()) === "jour"
    ? "assets/examen/salle-classe.webp"
    : "assets/examen/salle-classe-nuit.webp";
}
/* Énoncé TEXTE SEUL d'une question d'examen : mêmes informations
   que la face de carte masquée (cardQuestionHTML), sans l'image
   ni la carte. Renvoie { label, text } ou null. */
function examPromptText(q) {
  if (!q) return null;
  if (q.cardId && q.dir) {
    if (Q_FREE_DIRS.includes(q.dir)) return q.q ? { label: Q_DIR_LABEL[q.dir] || "", text: String(q.q) } : null;
    const card = bcCardById(q.cardId);
    if (!card) return q.q ? { label: "", text: String(q.q) } : null;
    const effDir = (q.dir === "phrase" && !q.sentence) ? "sens" : q.dir;
    const label = Q_DIR_LABEL[effDir] || "";
    if (effDir === "sens") return { label, text: `${card.title}${card.reading ? `（${card.reading}）` : ""}` };
    if (effDir === "lecture") {
      if (bcReadingRevealsNotion(card)) return q.q ? { label, text: String(q.q) } : null;
      return { label, text: String(card.title || "") };
    }
    if (effDir === "mot") return { label, text: String(card.sens || q.q || "") };
    if (effDir === "kanji") {
      const blurR = bcReadingRevealsNotion(card);
      const parts = [card.sens || ""];
      if (!blurR && card.reading) parts.push(`lecture : ${card.reading}`);
      return { label, text: parts.filter(Boolean).join(" — ") };
    }
    if (effDir === "phrase") return { label, text: String(q.sentence).replace(/＿+|□+|▢+/g, "？？？") };
    return q.q ? { label, text: String(q.q) } : null;
  }
  return q.q ? { label: "", text: String(q.q) } : null;
}
function renderExamClassroom() {
  const ov = $("#exam-classroom-overlay");
  if (!ov) return;
  const modal = $("#exam-overlay");
  const ex = (typeof examToday === "function") ? examToday() : null;
  if (!examRun || examRun.done || !ex || examClassroomDismissed || !modal || modal.classList.contains("hidden")) {
    ov.classList.add("hidden");
    return;
  }
  ov.classList.remove("hidden");
  $("#exam-classroom-bg").style.backgroundImage = `url("${examClassroomBg()}")`;
  const sup = examSupervisorToday();
  const supImg = $("#exam-classroom-sup");
  if (supImg.getAttribute("src") !== `assets/examen/surveillant-${sup.id}.webp`) supImg.src = `assets/examen/surveillant-${sup.id}.webp`;
  supImg.title = `Surveillant du jour : ${sup.name}`;
  const okImg = $("#exam-classroom-okuba");
  if (okImg) {
    const pose = examRun.phase === "intro" ? 1 : ((examRun.okubaPoseSeq && examRun.okubaPoseSeq[examRun.idx]) || 1);
    const src = examRun.phase === "fin" ? examOkubaFinSrc() : examOkubaSrc(pose);
    if (okImg.getAttribute("src") !== src) okImg.src = src;
    okImg.onerror = () => {
      // Repli en chaîne : fichier de pose/conclusion → pose 1 du set → neutre.
      const cur = okImg.getAttribute("src");
      const neutre = EXAM_OKUBA_NEUTRE + ".webp";
      if (!examRun || !examRun.okubaSet || examRun.okubaNeutre) { if (cur !== neutre) okImg.src = neutre; return; }
      const p1 = `${examRun.okubaSet}-p1.webp`;
      if (cur !== p1 && cur !== neutre) okImg.src = p1;
      else if (cur === p1) okImg.src = neutre;
    };
  }
  const n = ex.questions.length;
  const prog = $("#exam-classroom-progress");
  const txt = $("#exam-classroom-text");
  const box = $("#exam-classroom-choices");
  if (examRun.phase === "intro") {
    prog.textContent = `Examen du jour — ${n} questions`;
    txt.innerHTML = sup.guest
      ? `Aujourd'hui, pour le Protocole des Examens Officiels, un examinateur invité nous fait l'honneur de sa présence : <strong>${bcEsc(sup.name)}</strong>. Silence, il vous a à l'œil.`
      : `Bienvenue dans la salle d'examen. Aujourd'hui, c'est <strong>${bcEsc(sup.name)}</strong> qui surveille l'épreuve — et les illustrations des cartes restent à la porte : ici, seules les questions comptent. Concentre-toi… et bonne chance !`;
    box.innerHTML = `<button type="button" class="exam-classroom-choice single" id="exam-classroom-start">Commencer l'examen</button>`;
    $("#exam-classroom-start").addEventListener("click", () => { examRun.phase = "q"; renderExamClassroom(); });
    return;
  }
  if (examRun.phase === "fin") {
    prog.textContent = `Examen terminé — ${n} questions`;
    txt.innerHTML = `Voyons ce que ça donne.`;
    box.innerHTML = `<button type="button" class="exam-classroom-choice single" id="exam-classroom-results">Voir les résultats</button>`;
    $("#exam-classroom-results").addEventListener("click", () => { const e2 = (typeof examToday === "function") ? examToday() : null; if (e2) finishExam(e2); });
    return;
  }
  const q = ex.questions[examRun.idx];
  if (!q) { ov.classList.add("hidden"); return; }
  prog.textContent = `Question ${examRun.idx + 1}/${n} · Surveillant : ${sup.name}`;
  const p = examPromptText(q);
  const label = p && p.label ? `<span class="exam-q-dir">${bcEsc(p.label)}</span> ` : "";
  const body = p && p.text ? bcEsc(p.text) : (q.q ? bcEsc(q.q) : "Question");
  txt.innerHTML = `${label}${body}`;
  box.innerHTML = q.choices.map((c, i) => `<button type="button" class="exam-classroom-choice" data-idx="${i}">${bcEsc(c)}</button>`).join("");
  box.querySelectorAll(".exam-classroom-choice").forEach(b => b.addEventListener("click", () => examAnswer(+b.dataset.idx)));
}

/* ── Révision libre (Bibliothèque, demande du joueur, 2026-12-02) ──
   Entraînement façon Anki, À CÔTÉ de l'examen du jour : le joueur
   révise ses flashcards QUAND IL VEUT, sans enjeu — AUCUNE
   récompense (ni Potins, ni Baies, ni pointage Psy : les verrous
   quotidiens restent les seules sources) et aucun compteur
   d'affinité touché. Pioche : cartes au hasard parmi la collection
   POSSÉDÉE uniquement (P.cards.owned ∩ MJ.cardCatalogue).
   Déroulé : recto (gabarit V4) → toucher pour retourner (verso :
   sens + exemple intégralement en furigana) → « Je savais ✓ » /
   « À revoir ✗ ». Une carte « À revoir » est REMISE EN QUEUE de
   file : elle repasse jusqu'à être sue, ou jusqu'à l'arrêt choisi
   par le joueur (bouton « Arrêter » ou croix, à tout moment).
   Boucle de progression : à la fin de la session (ou à l'arrêt),
   UN input `revision_libre` { failedCardIds, seen, known } part au
   MJ via logInput — il rendra ces cartes prioritaires dans les
   examens et quiz futurs. Aucune autre écriture côté MJ : la
   session ne touche ni aux soldes, ni aux jauges, ni aux stamps.
   (2026-12-02 : elle alimente en revanche P.cardStats, la maîtrise
   par carte — champ propre au joueur, voir recordCardResult.) */
let revisionRun = null; // { queue:[ids], pos, flipped, seen, known, failedIds:[], failedSet:Set, over, logged, curMode, curDir, curFor }
/* ── Modes de test à masquage (validés par le joueur, 2026-12-02) ──
   La révision ne présente plus toujours la carte dans le même sens :
   le joueur choisit le mode AVANT la session (ou « Mélangé » : un
   masque tiré par carte parmi les modes applicables). La partie
   cachée n'est PAS dans le DOM avant révélation (les gabarits
   reçoivent des options hide* qui remplacent le champ par un
   placeholder, jamais par son contenu) ; toucher retourne la carte
   vers la face complète, puis « Je savais / À revoir » comme avant.
   Applicabilité : pas de lecture distincte de la notion → pas de
   mode Lecture ; pour la grammaire, la « notion » est la forme.
   Directions comptées pour la maîtrise : classique → « sens »,
   sens seul → « mot ». Tirage : les cartes MAÎTRISÉES ont un poids
   ÷ 3 (elles sortent plus tard/moins souvent, jamais exclues). */
const REV_MODES = [
  { id: "classique", label: "Classique", dir: "sens", desc: "Notion + lecture affichées → retrouve le sens (le mode habituel)." },
  { id: "lecture", label: "Lecture masquée", dir: "lecture", desc: "La notion seule, lecture cachée → retrouve sa lecture." },
  { id: "sens", label: "Sens seul", dir: "mot", desc: "Le sens seul, notion et lecture cachées → retrouve le mot et sa lecture." },
  { id: "kanji", label: "Kanji masqué", dir: "kanji", desc: "Lecture + sens affichés, notion cachée → choisis la bonne écriture parmi 6 propositions (QCM, depuis le 2026-12-04)." },
  { id: "melange", label: "Mélangé", dir: null, desc: "Un masque différent à chaque carte, tiré parmi ceux qu'elle permet." }
];
let revisionMode = "classique";
/* ANTI-FUITE MODE « KANJI MASQUÉ » (2026-12-04, signalement du joueur) :
   ce mode affiche lecture + sens et cache la notion — il n'a de sens
   que si la notion contient un kanji à retrouver. Pour les cartes
   dont le titre est 100 % kana (formes de grammaire comme
   〜ないではいられない, mots en kana), la « lecture » affichée EST la
   réponse, caractère pour caractère : la révision était faussée
   (impossible de se tromper). Le mode n'est donc applicable qu'aux
   cartes dont le titre contient au moins un kanji et dont la lecture
   diffère du titre ; sinon repli sur « classique » (revResolveMode)
   et le mode « Mélangé » ne le tire jamais pour ces cartes. */
function revTitleHasKanji(card) {
  return /[㐀-鿿豈-﫿]/.test(String((card && card.title) || ""));
}
function revApplicableModes(card) {
  const modes = ["classique", "sens"];
  /* Mode « lecture » exclu quand la lecture révèle la notion
     (bcReadingRevealsNotion, 2026-12-06 : lecture == notion pour la
     grammaire — la notion affichée donnerait la réponse). */
  if (card && card.reading && String(card.reading).trim() && !bcReadingRevealsNotion(card)) modes.splice(1, 0, "lecture");
  if (card && revTitleHasKanji(card) && card.reading !== card.title) modes.push("kanji");
  return modes;
}
function revResolveMode(card) {
  const app = revApplicableModes(card);
  if (revisionMode !== "melange") return app.includes(revisionMode) ? revisionMode : "classique";
  return app[Math.floor(Math.random() * app.length)];
}
const revModeDir = mode => (REV_MODES.find(m => m.id === mode) || REV_MODES[0]).dir || "sens";
/* File pondérée : clé aléatoire rand^(1/poids) triée décroissante —
   poids 1/3 pour les maîtrisées → clés stochastiquement plus petites
   → elles arrivent plus loin dans la file, sans jamais en sortir. */
function revisionWeightedQueue(pool) {
  return pool
    .map(c => ({ id: c.id, key: Math.pow(Math.random(), cardIsMastered(c.id) ? 3 : 1) }))
    .sort((a, b) => b.key - a.key)
    .map(x => x.id);
}
/* Flip de révision selon le mode : face « question » à champs cachés
   (absents du DOM), face « réponse » complète permettant de se juger. */
function revisionFlipHTML(card, mode) {
  if (!mode || mode === "classique") return cardFlipHTML(card);
  let front, back;
  if (mode === "lecture") { front = cardRectoHTML(card, { hideReading: true }); back = cardVersoHTML(card); }
  else if (mode === "sens") { front = cardVersoHTML(card, { hideNotion: true, hideReading: true, hideExemple: true }); back = cardVersoHTML(card); }
  else if (mode === "kanji") { front = cardVersoHTML(card, { hideNotion: true, hideExemple: true, hideReading: bcReadingRevealsNotion(card) }); back = cardRectoHTML(card); }
  else return cardFlipHTML(card);
  return `<div class="bc-flip"><div class="bc-flip-inner">
    <div class="bc-face bc-front">${front}</div>
    <div class="bc-face bc-back">${back}</div>
  </div></div>`;
}
/* ── QCM « écriture » de la Révision libre (demande du joueur,
   2026-12-04 : « Quand la réponse est un kanji, fais-moi un QCM,
   propose des réponses sous la carte (6), je clique la bonne —
   sans que les okurigana ne spoilent la réponse ») ──
   En mode « kanji » (réponse = la forme écrite : vocabulaire avec
   kanji ET cartes kanji), la révision ne demande plus de deviner
   la forme « dans sa tête » avec auto-évaluation : 6 propositions
   cliquables sous la carte, verdict immédiat, le clic COMPTE
   (sue / à revoir + remise en file si erreur, comme avant).
   Distracteurs anti-spoil : tous partagent la MÊME terminaison
   kana (okurigana) que la bonne forme — formes réelles d'autres
   cartes de même terminaison, et fausses combinaisons fabriquées
   (kanji d'autres cartes + l'okurigana de la cible). Pour une
   carte kanji (un seul caractère), les propositions sont des
   kanji seuls. Jamais le titre d'une carte de même lecture
   (écriture alternative légitime = ambiguïté interdite). */
/* Squelette d'une forme écrite : les kana (okurigana) restent en
   place, chaque kanji devient un emplacement null. Ex. 振り込む →
   [null, り, null, む] ; 任せる → [null, せ, る] ; 返 → [null].
   Les distracteurs partagent le squelette de la réponse : mêmes
   kana aux mêmes places, seuls les kanji changent — l'okurigana
   ne peut donc jamais désigner la réponse par élimination. */
function revSkeleton(title) {
  return String(title || "").split("").map(ch => /[㐀-鿿豈-﫿]/.test(ch) ? null : ch);
}
function revKanjiCharsPool() {
  const cat = cardCatalogue() || [];
  const chars = new Set();
  cat.forEach(c => String(c.title || "").split("").forEach(ch => { if (/[㐀-鿿豈-﫿]/.test(ch)) chars.add(ch); }));
  return [...chars];
}
function revShuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = arr[i]; arr[i] = arr[j]; arr[j] = t; }
  return arr;
}
function revKanjiChoices(card) {
  const correct = String(card.title || "");
  const skel = revSkeleton(correct);
  const slots = skel.map((c, i) => c === null ? i : -1).filter(i => i >= 0);
  if (!slots.length) return [correct];
  const cat = cardCatalogue() || [];
  const sameReading = new Set(cat.filter(c => c.id !== card.id && c.reading && card.reading && c.reading === card.reading).map(c => String(c.title)));
  const seen = new Set([correct]);
  const out = [];
  const push = s => { s = String(s || ""); if (s && !seen.has(s) && !sameReading.has(s)) { seen.add(s); out.push(s); } };
  const pool = revShuffle(revKanjiCharsPool().filter(ch => !correct.includes(ch)));
  /* 1) formes réelles d'autres cartes partageant le même squelette */
  cat.forEach(c => {
    if (c.id === card.id || !revTitleHasKanji(c)) return;
    const s2 = revSkeleton(c.title);
    if (s2.length === skel.length && s2.every((x, i) => (x === null) === (skel[i] === null) && (x === null || x === skel[i]))) push(c.title);
  });
  /* 2) fausses combinaisons : UN emplacement kanji remplacé par un
     kanji d'une autre carte, okurigana intacts (ex. 任り込む). */
  for (const ch of pool) {
    if (out.length >= 5) break;
    for (const i of slots) { if (out.length >= 5) break; const a = correct.split(""); a[i] = ch; push(a.join("")); }
  }
  /* 3) si besoin, DEUX emplacements remplacés (composés, cartes kanji…) */
  if (out.length < 5 && slots.length > 1) {
    outer: for (const a of pool) for (const b of pool) {
      if (a === b) continue;
      const arr = correct.split(""); arr[slots[0]] = a; arr[slots[1]] = b; push(arr.join(""));
      if (out.length >= 5) break outer;
    }
  }
  /* 4) dernier recours (toute petite collection) : autres formes avec kanji */
  if (out.length < 5) cat.forEach(c => { if (c.id !== card.id && revTitleHasKanji(c)) push(c.title); });
  const choices = out.slice(0, 5);
  choices.push(correct);
  return revShuffle(choices);
}
function revQcmHTML(run, card) {
  const picked = run.qcmPicked;
  const answered = picked !== null && picked !== undefined;
  const btns = (run.qcm || []).map((ch, i) => {
    let cls = "rev-qcm-choice", dis = "";
    if (answered) {
      dis = " disabled";
      if (ch === String(card.title)) cls += " good";
      else if (ch === picked) cls += " bad";
    }
    return `<button class="${cls}" data-qcm-idx="${i}"${dis}>${bcEsc(ch)}</button>`;
  }).join("");
  if (!answered) return `<p class="bst-hint">Choisis la bonne écriture parmi les ${run.qcm ? run.qcm.length : 6} propositions.</p><div class="rev-qcm">${btns}</div>`;
  const okPick = picked === String(card.title);
  return `<div class="rev-qcm">${btns}</div>
    <p class="rev-qcm-verdict ${okPick ? "ok" : "ko"}">${okPick ? "✅ Bonne réponse !" : `❌ C'était : <strong>${bcEsc(card.title)}</strong> (${bcEsc(card.reading)})`}</p>
    <div class="rev-actions"><button class="rev-btn rev-next" id="rev-btn-next">Carte suivante →</button></div>`;
}
function revisionQcmPick(idx) {
  const run = revisionRun;
  if (!run || run.over || run.qcmPicked !== null && run.qcmPicked !== undefined) return;
  if (run.curMode !== "kanji" || !run.qcm) return;
  const card = revisionCurrentCard();
  if (!card) return;
  const picked = run.qcm[idx];
  if (picked === undefined) return;
  run.qcmPicked = picked;
  const knew = picked === String(card.title);
  recordCardResult(card.id, knew, "kanji"); // maîtrise, direction « kanji »
  const fxQ = drainMasteryFX(); // animation étoile si ce clic vient de maîtriser la carte (2026-12-04)
  if (fxQ.length) showMasteryFX(document.querySelector("#revision-overlay"), card.title, fxQ[0].regained);
  run.seen++;
  if (knew) run.known++;
  else {
    if (!run.failedSet.has(card.id)) { run.failedSet.add(card.id); run.failedIds.push(card.id); }
    run.queue.push(card.id); // ratée : elle REVIENT dans la file, comme un « À revoir »
  }
  renderRevision();
}
function revisionQcmNext() {
  const run = revisionRun;
  if (!run || run.over) return;
  run.pos++;
  run.flipped = false;
  run.qcmPicked = null;
  if (run.pos >= run.queue.length) finishRevision();
  else renderRevision();
}

/* ── Sélection des sets à réviser (passage de set, 2026-12-02) ────
   Avant une session, le joueur coche le ou les sets à réviser
   (cases dans l'entrée de révision et dans la modale des modes).
   PAR DÉFAUT, seul le set EN COURS est coché. État de session
   (non persisté) : revisionSetsSel = Set de clés de sets, ou null
   tant que le joueur n'a rien touché (défaut appliqué). */
let revisionSetsSel = null;
function revisionSelectedSets() {
  const list = bcSetList();
  if (!list.length) return [];
  if (!revisionSetsSel) revisionSetsSel = new Set([String(bcDisplaySet())]);
  return list.filter(s => revisionSetsSel.has(String(s)));
}
function revisionSetsHTML() {
  const list = bcSetList();
  if (list.length <= 1) return ""; // un seul set au catalogue : pas de sélecteur
  const sel = new Set(revisionSelectedSets().map(String));
  return `<div class="rev-sets-row" role="group" aria-label="Sets à réviser">
    <span class="rev-sets-label">Sets à réviser :</span>
    ${list.map(s => `<label class="rev-set-chip"><input type="checkbox" data-revset="${bcEsc(s)}" ${sel.has(String(s)) ? "checked" : ""}> ${bcEsc(bcSetLabel(s))}</label>`).join("")}
  </div>`;
}
function bindRevisionSets(root, rerender) {
  if (!root) return;
  root.querySelectorAll("[data-revset]").forEach(cb => cb.addEventListener("change", () => {
    if (!revisionSetsSel) revisionSetsSel = new Set([String(bcDisplaySet())]);
    if (cb.checked) revisionSetsSel.add(String(cb.dataset.revset));
    else revisionSetsSel.delete(String(cb.dataset.revset));
    if (rerender) rerender();
  }));
}
function revisionPool() {
  const cat = cardCatalogue(); if (!cat) return [];
  const owned = cardsOwnedSet();
  const sel = new Set(revisionSelectedSets().map(String));
  return cat.filter(c => owned.has(c.id) && sel.has(String(c.set)));
}
/* ── Cartes maîtrisées en révision libre (demande du joueur,
   2026-12-07, trois versions) : sur l'écran de lancement, un
   encart « Cartes déjà maîtrisées » propose Inclure / Ne pas
   inclure, et le nombre de cartes de la séance suit le choix.
   Défaut : Inclure. Révision libre UNIQUEMENT — ni l'examen ni
   le quiz d'Okuba ne sont touchés. État de session, non
   persisté. */
let revisionInclureMaitrisees = true;
function revisionSessionPool() {
  const pool = revisionPool();
  if (revisionInclureMaitrisees) return pool;
  return pool.filter(c => !cardIsMastered(c.id));
}
function revisionMasteryCardHTML(masteredCount) {
  return `<div class="rev-mastery-card">
    <p class="rev-mastery-title">Cartes déjà maîtrisées</p>
    <p class="exam-note">Les inclure dans cette séance, ou ne réviser que les cartes en cours d'apprentissage ? Tu en as <strong>${masteredCount} maîtrisée${masteredCount > 1 ? "s" : ""}</strong> ★ dans les sets cochés.</p>
    <div class="rev-mastery-btns" role="group" aria-label="Cartes maîtrisées : inclure ou non">
      <button class="rev-mastery-btn${revisionInclureMaitrisees ? " active" : ""}" data-revmastery="inclure">Inclure</button>
      <button class="rev-mastery-btn${!revisionInclureMaitrisees ? " active" : ""}" data-revmastery="exclure">Ne pas inclure</button>
    </div>
  </div>`;
}
function bindRevisionMastery(root, rerender) {
  if (!root) return;
  root.querySelectorAll("[data-revmastery]").forEach(b => b.addEventListener("click", () => {
    revisionInclureMaitrisees = b.dataset.revmastery === "inclure";
    if (rerender) rerender();
  }));
}
/* ── Nombre de cartes de la séance (validé par le joueur,
   2026-12-07, trois versions) : avant de lancer, l'appli
   demande combien de cartes réviser, par paliers de dix
   (10, 20, 30, 40, 50 — plafonnés à 50 par correction du
   joueur du même jour), dans la limite des cartes
   disponibles APRÈS le filtre des maîtrisées ci-dessus ;
   « Toutes » = le pool entier (comportement historique,
   choix par défaut). La
   séance pioche ce nombre de cartes dans la file pondérée
   habituelle. Pendant la séance, le fonctionnement existant
   s'applique tel quel : une carte réussie (déclarée en mode
   libre, correcte en QCM) sort DÉFINITIVEMENT ; une carte
   ratée retourne dans la file et revient plus tard ; la
   séance boucle donc jusqu'à ce que toutes les cartes
   choisies aient été réussies au moins une fois — le nombre
   de présentations peut dépasser le nombre choisi. Révision
   libre uniquement. État de session, non persisté. */
let revisionCountSel = null; // null = toutes les cartes disponibles
function revisionEffectiveCount(avail) {
  return (revisionCountSel && revisionCountSel < avail) ? revisionCountSel : avail;
}
function revisionCountHTML(avail) {
  if (avail <= 10) return ""; // aucun choix utile : la séance prend tout
  const sel = revisionEffectiveCount(avail);
  let chips = "";
  // Paliers plafonnés à 50 (correction du joueur, 2026-12-07 :
  // personne ne fait plus de cartes que ça en une session) —
  // au-delà, seul le choix explicite « Toutes » reste proposé.
  for (let n = 10; n < avail && n <= 50; n += 10) chips += `<button class="rev-count-chip${sel === n ? " active" : ""}" data-revcount="${n}">${n}</button>`;
  chips += `<button class="rev-count-chip${sel === avail ? " active" : ""}" data-revcount="all">Toutes (${avail})</button>`;
  return `<div class="rev-count-block">
    <p class="rev-count-label">Combien de cartes réviser ?</p>
    <div class="rev-count-row" role="group" aria-label="Nombre de cartes de la séance">${chips}</div>
  </div>`;
}
function bindRevisionCount(root, rerender) {
  if (!root) return;
  root.querySelectorAll("[data-revcount]").forEach(b => b.addEventListener("click", () => {
    revisionCountSel = b.dataset.revcount === "all" ? null : +b.dataset.revcount;
    if (rerender) rerender();
  }));
}
/* Toutes les cartes possédées, tous sets confondus (pour distinguer
   « collection vide » de « aucun set coché » dans les messages). */
function revisionOwnedAll() {
  const cat = cardCatalogue(); if (!cat) return [];
  const owned = cardsOwnedSet();
  return cat.filter(c => owned.has(c.id));
}
function renderRevisionEntry() {
  const slot = $("#revision-slot");
  if (!slot) return;
  const pool = revisionPool();
  if (!revisionOwnedAll().length) {
    slot.innerHTML = `<div class="lieu-action-card revision-entry">
      <p>🔁 <strong>Révision libre</strong> — entraîne-toi sur tes cartes quand tu veux, façon Anki, sans enjeu.</p>
      <p class="exam-note">Ta collection est encore vide : ouvre des boosters au ${SHOP_NAME} pour récolter des cartes, puis reviens t'entraîner ici librement.</p>
    </div>`;
    return;
  }
  const curMode = REV_MODES.find(m => m.id === revisionMode) || REV_MODES[0];
  const masteredCount = pool.filter(c => cardIsMastered(c.id)).length;
  const sessionPool = revisionSessionPool();
  slot.innerHTML = `<div class="lieu-action-card revision-entry">
    <p>🔁 <strong>Révision libre</strong> — entraînement sans enjeu, illimité : aucune récompense, juste pour le plaisir de réviser.</p>
    ${revisionSetsHTML()}
    ${pool.length
      ? `<p class="exam-note">Des cartes des sets cochés de ta collection sortent au hasard. Retourne chaque carte, dis si tu savais : les « À revoir » reviennent jusqu'à ce que tu les saches — et elles deviendront prioritaires dans tes prochains tests.</p>`
      : `<p class="exam-note"><strong>Aucun set coché</strong> (ou aucune carte possédée dans les sets cochés) : coche au moins un set ci-dessus pour pouvoir réviser.</p>`}
    ${masteredCount > 0 ? revisionMasteryCardHTML(masteredCount) : ""}
    ${revisionCountHTML(sessionPool.length)}
    <div class="rev-mode-row" role="group" aria-label="Mode de révision">
      ${REV_MODES.map(m => `<button class="rev-mode-chip${revisionMode === m.id ? " active" : ""}" data-revmode="${m.id}">${m.label}</button>`).join("")}
    </div>
    <p class="exam-note rev-mode-desc">${curMode.desc}</p>
    ${pool.length ? `<p class="rev-session-count"><span>Cartes dans la séance</span><strong id="rev-session-count">${revisionEffectiveCount(sessionPool.length)}</strong></p>` : ""}
    <button class="action-btn" id="revision-start-btn">Commencer la révision</button>
  </div>`;
  bindRevisionSets(slot, renderRevisionEntry);
  bindRevisionMastery(slot, renderRevisionEntry);
  bindRevisionCount(slot, renderRevisionEntry);
  slot.querySelectorAll("[data-revmode]").forEach(b => b.addEventListener("click", () => { revisionMode = b.dataset.revmode; renderRevisionEntry(); }));
  slot.querySelector("#revision-start-btn").addEventListener("click", startRevision);
}
function shuffleIds(ids) {
  const a = ids.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; }
  return a;
}
function startRevision() {
  // Aucun set coché : lancement EMPÊCHÉ, message clair (passage de set).
  if (bcSetList().length > 1 && revisionSelectedSets().length === 0) { toast("🗂️ Coche au moins un set à réviser avant de commencer !"); return; }
  const pool = revisionSessionPool();
  if (!pool.length) {
    if (!revisionOwnedAll().length) { toast("🔁 Ta collection est encore vide — ouvre des boosters au " + SHOP_NAME + " !"); return; }
    if (revisionPool().length) { toast("🌟 Toutes les cartes des sets cochés sont déjà maîtrisées — choisis « Inclure » pour les revoir quand même !"); return; }
    toast("🗂️ Aucune carte possédée dans les sets cochés — coche un set où tu as des cartes !");
    return;
  }
  let queue = revisionWeightedQueue(pool);
  if (revisionCountSel && revisionCountSel < queue.length) queue = queue.slice(0, revisionCountSel); // nombre choisi (paliers de dix) : la séance pioche ce nombre de cartes dans le pool filtré
  revisionRun = { queue, total: queue.length, pos: 0, flipped: false, seen: 0, known: 0, failedIds: [], failedSet: new Set(), over: false, logged: false, curMode: null, curDir: "sens", curFor: null, qcm: null, qcmFor: null, qcmPicked: null };
  $("#revision-overlay").classList.remove("hidden");
  renderRevision();
}
function revisionCurrentCard() {
  if (!revisionRun || revisionRun.pos >= revisionRun.queue.length) return null;
  return bcCardById(revisionRun.queue[revisionRun.pos]);
}
function renderRevision() {
  const box = $("#revision-content");
  if (!box || !revisionRun) return;
  const run = revisionRun;
  if (run.over) { renderRevisionRecap(); return; }
  const card = revisionCurrentCard();
  if (!card) { finishRevision(); return; }
  /* Mode effectif de CETTE présentation (résolu une fois par carte
     affichée : en Mélangé, il ne re-tire pas au simple retournement). */
  const forKey = run.pos + ":" + card.id;
  if (run.curFor !== forKey) { run.curMode = revResolveMode(card); run.curDir = revModeDir(run.curMode); run.curFor = forKey; }
  const modeLabel = (REV_MODES.find(m => m.id === run.curMode) || REV_MODES[0]).label;
  const restantes = run.queue.length - run.pos;
  /* Mode « kanji » = QCM d'écriture (2026-12-04) : pas de flip —
     la face réponse ne doit exister nulle part, même cachée. La
     face question seule + 6 propositions cliquables dessous. */
  const isQcm = run.curMode === "kanji";
  if (isQcm && run.qcmFor !== forKey) { run.qcm = revKanjiChoices(card); run.qcmFor = forKey; run.qcmPicked = null; }
  box.innerHTML = `
    <p class="rev-progress">Vues : <strong>${run.seen}</strong> · Sues : <strong>${run.known}</strong> · À revoir : <strong>${run.failedIds.length}</strong><br>
    <span class="rev-restantes">${run.total ? `Séance de ${run.total} carte(s) · ` : ""}Encore ${restantes} carte(s) dans la file · Mode : <strong>${modeLabel}</strong></span></p>
    <div class="revision-card">${isQcm ? `<div class="bc-qcm-front">${cardVersoHTML(card, { hideNotion: true, hideExemple: true, hideReading: bcReadingRevealsNotion(card) })}</div>` : revisionFlipHTML(card, run.curMode)}</div>
    ${isQcm ? revQcmHTML(run, card) : (run.flipped ? `
      <div class="rev-actions">
        <button class="rev-btn rev-known" id="rev-btn-known">Je savais ✓</button>
        <button class="rev-btn rev-review" id="rev-btn-review">À revoir ✗</button>
      </div>` : `<p class="bst-hint">${run.curMode === "classique" ? "Touche la carte pour voir le verso (sens + exemple)." : "Touche la carte pour révéler la partie cachée et te vérifier."}</p>`)}
    <button class="rev-stop" id="rev-btn-stop">Arrêter la session</button>`;
  if (isQcm) {
    box.querySelectorAll("[data-qcm-idx]").forEach(b => b.addEventListener("click", () => revisionQcmPick(+b.dataset.qcmIdx)));
    const bn = $("#rev-btn-next"); if (bn) bn.addEventListener("click", revisionQcmNext);
  } else {
    const flip = box.querySelector(".bc-flip");
    if (flip) {
      if (run.flipped) flip.classList.add("flipped");
      flip.addEventListener("click", () => {
        if (!revisionRun || revisionRun.over) return;
        revisionRun.flipped = !revisionRun.flipped;
        renderRevision();
      });
    }
    const bk = $("#rev-btn-known"); if (bk) bk.addEventListener("click", () => revisionAnswer(true));
    const br = $("#rev-btn-review"); if (br) br.addEventListener("click", () => revisionAnswer(false));
  }
  $("#rev-btn-stop").addEventListener("click", finishRevision);
}
function revisionAnswer(knew) {
  const run = revisionRun;
  if (!run || run.over || !run.flipped) return; // on ne juge qu'après révélation du verso
  const card = revisionCurrentCard();
  if (!card) { finishRevision(); return; }
  recordCardResult(card.id, knew, run.curDir || "sens"); // maîtrise par carte (2026-12-02) : chaque évaluation compte, dans la direction du mode joué
  const fxA = drainMasteryFX(); // animation étoile si cette évaluation vient de maîtriser la carte (2026-12-04)
  if (fxA.length) showMasteryFX(document.querySelector("#revision-overlay"), card.title, fxA[0].regained);
  run.seen++;
  if (knew) run.known++;
  else {
    if (!run.failedSet.has(card.id)) { run.failedSet.add(card.id); run.failedIds.push(card.id); }
    run.queue.push(card.id); // « À revoir » : la carte REVIENT dans la file de la session
  }
  run.pos++;
  run.flipped = false;
  if (run.pos >= run.queue.length) finishRevision();
  else renderRevision();
}
function logRevisionOnce() {
  const run = revisionRun;
  if (!run || run.logged) return;
  run.logged = true;
  if (run.seen < 1) return; // session ouverte puis refermée sans rien voir : rien à transmettre
  logInput("revision_libre", { failedCardIds: run.failedIds.slice(), seen: run.seen, known: run.known });
}
function finishRevision() {
  if (!revisionRun) return;
  revisionRun.over = true;
  logRevisionOnce();
  renderRevisionRecap();
}
function renderRevisionRecap() {
  const box = $("#revision-content");
  if (!box || !revisionRun) return;
  const run = revisionRun;
  box.innerHTML = `
    <p class="rev-recap-title">📚 Session terminée</p>
    <p class="rev-recap-line">Tu as revu <strong>${run.seen}</strong> carte(s) : <strong>${run.known}</strong> sue(s)${run.failedIds.length ? `, et <strong>${run.failedIds.length}</strong> à retravailler` : " — sans aucun « à revoir », bravo !"}.</p>
    ${run.failedIds.length ? `<p class="exam-note">Tes cartes « à revoir » seront prioritaires dans tes prochains examens et quiz.</p>` : ""}
    <p class="exam-note">Entraînement libre : aucune récompense — c'était juste pour toi.</p>
    <div class="rev-recap-btns">
      <button class="buy-btn" id="rev-btn-again">Recommencer</button>
      <button class="buy-btn replay" id="rev-btn-done">Terminer</button>
    </div>`;
  $("#rev-btn-again").addEventListener("click", startRevision);
  $("#rev-btn-done").addEventListener("click", closeRevision);
}
function closeRevision() {
  if (revisionRun && !revisionRun.over) logRevisionOnce(); // arrêt par la croix : la session se transmet quand même
  revisionRun = null;
  $("#revision-overlay").classList.add("hidden");
  renderRevisionEntry(); // le compteur de collection a pu changer entre-temps
}
$("#btn-close-revision").addEventListener("click", closeRevision);

/* ═══════════════ SAISIES ═══════════════ */
/* PORTIONS ne sert plus qu'à relire les ANCIENNES entrées « curseur »
   du journal (affichage et correction de portion) : la refonte S6
   (2026-12-05) a supprimé le curseur et la rangée satiété pour les
   nouvelles entrées — voir la section Repas ci-dessous. */
const PORTIONS = ["", "Frugal", "Léger", "Repas normal", "Copieux", "Festin"];
let selEffort = null, selFeeling = null, selConfidence = null;

function chipSelect(containerSel, attr, cb) {
  $$(containerSel + " .chip").forEach(ch => ch.addEventListener("click", () => {
    $$(containerSel + " .chip").forEach(c => c.classList.remove("selected"));
    ch.classList.add("selected"); cb(ch.dataset[attr]);
  }));
}
chipSelect("#feeling-row", "feeling", v => selFeeling = v);
chipSelect("#confidence-row", "confidence", v => selConfidence = v);

/* ── Anti-abus : Boisson, Effort et Japonais = UN pointage par jour ──
   Le pointage du jour (y compris via « Aucun ») verrouille la carte
   jusqu'au lendemain : plaque « POINTÉ » + valeur choisie affichée,
   contrôles désactivés. Réouverture automatique le lendemain, par la
   date. La carte Repas n'est PAS concernée (plusieurs repas par jour). */
function axisStamp(axis) {
  const s = P.stamps && P.stamps[axis];
  return s && s.date === todayStr() ? s : null;
}
function stampAxis(axis, label, extra) { P.stamps[axis] = Object.assign({ date: todayStr(), label }, extra || {}); save(); }
/* ── Verrou Psy ÉTENDU (correctif du joueur, 2026-12-01) ──
   La règle « UN pointage Psy par journée » vaut QUELLE QUE SOIT LA
   SOURCE — or le stamp psy ne couvre que les pointages faits dans
   l'appli et les procurations MJ. Deux autres sources existent :
   (b) l'examen de la Bibliothèque terminé aujourd'hui : le terminer
   COMPTE l'étude du jour (le MJ applique les points en lisant le
   résultat) — son résultat vit dans P.examResults, écrit par l'appli
   elle-même à la complétion, donc visible immédiatement ;
   (c) les points Psy appliqués par le MJ pour aujourd'hui (examen
   jugé, étude par procuration sans stamp…) : ils se lisent dans les
   données synchronisées — l'entrée `history` du jour (champ psy non
   nul = points Psy du jour comptés par le MJ).
   psyPointageToday() renvoie le pointage Psy du jour sous la forme
   d'un stamp {date, label}, quelle qu'en soit la source, ou null.
   Le libellé sert à la plaque POINTÉ : le joueur voit CE QUI a déjà
   pointé sa journée. Réinitialisation automatique au changement de
   journée de jeu : tout est daté par todayStr() (frontière 04:00). */
function psyPointageToday() {
  if (!P) return null;
  const s = axisStamp("psy");
  if (s) return s; // (a) pointage appli ou procuration MJ
  const er = examResultFor(todayStr());
  if (er) return { date: todayStr(), label: `Examen de la Bibliothèque (${er.score}/${er.total})` }; // (b)
  const h = (P.history || []).find(e => e && e.d === todayStr() && typeof e.psy === "number");
  if (h) return { date: todayStr(), label: "Points Psy appliqués par le MJ" }; // (c)
  return null;
}
const SAISIE_LOCKS = [
  { axis: "eau",    card: "#card-eau",    plaque: "#stamp-plaque-eau" },
  { axis: "combat", card: "#card-combat", plaque: "#stamp-plaque-combat" },
  { axis: "psy",    card: "#card-psy",    plaque: "#stamp-plaque-psy" },
  { axis: "electrik", card: "#card-electrik", plaque: "#stamp-plaque-electrik" },
  { axis: "spectre",  card: "#card-spectre",  plaque: "#stamp-plaque-spectre" }
];
function renderSaisieLocks() {
  if (!P) return;
  for (const cfg of SAISIE_LOCKS) {
    const card = $(cfg.card), plaque = $(cfg.plaque);
    if (!card || !plaque) continue;
    // Psy : le verrou lit TOUTES les sources du jour (psyPointageToday),
    // pas seulement le stamp — un examen passé ou des points MJ
    // verrouillent la carte exactement comme un pointage dans l'appli.
    const s = cfg.axis === "psy" ? psyPointageToday() : axisStamp(cfg.axis);
    card.classList.toggle("locked", !!s);
    plaque.classList.toggle("hidden", !s);
    if (s) plaque.textContent = `POINTÉ — ${s.label} · la carte rouvre demain`;
    card.querySelectorAll("button").forEach(b => {
      if (b.classList.contains("card-fold-head")) return; // REPLI DES ENCARTS : la ligne de résumé reste toujours touchable, même carte verrouillée
      if (!s && b.id === "btn-effort") { b.disabled = !selEffort; return; }
      b.disabled = !!s;
    });
  }
  // les boutons « Aucun » gardent la trace visuelle s'ils ont servi au pointage
  const c = axisStamp("combat"), j = axisStamp("psy");
  $("#btn-effort-none").classList.toggle("pointed", !!(c && c.label.indexOf("Aucun") === 0));
  $("#btn-study-none").classList.toggle("pointed", !!(j && j.label.indexOf("Aucun") === 0));
  renderGymPrice(); // le bouton de la salle affiche toujours le prix du jour (compte à rebours)
  renderFutureCards(); // PRÉ-CÂBLAGE AXES FUTURS : visibilité et états des cartes des axes futurs (no-op tant qu'ils sont verrouillés)
  renderCardFolds(); // REPLI DES ENCARTS TERMINÉS : recalculé aux mêmes points que les verrous (saisies, lieux, adoption, pointages)
}

/* ── REPLI AUTOMATIQUE DES ENCARTS DE POINTAGE TERMINÉS
   (demande du joueur, 2026-12-06) ─────────────────────────────
   Dès que TOUS les pointages d'un encart sont faits, l'encart se
   replie tout seul en UNE ligne de résumé (« ✓ Effort — Aucun
   effort · Séance à la salle terminée (+40 Potins) ▸ ») : les
   boutons de pointage disparaissent de la page. Un toucher sur la
   ligne (chevron) déroule l'encart pour reconsulter le détail ;
   le dépliage manuel est un état de SESSION (cardFoldOpen),
   remis à zéro à chaque entrée d'écran (voir showScreen) — donc
   l'encart se referme quand on quitte l'écran, à la Pointeuse
   comme dans les lieux. Le lendemain, les pointages repartent à
   zéro (stamps et créneaux datés par todayStr, frontière 04:00) :
   aucun état de complétion ne survit, l'encart se rouvre en
   pleine taille tout seul.
   INTERCONNEXION : les cartes sont des composants UNIQUES
   déplacés par movePanelInto entre l'écran des saisies et les
   lieux — le repli est implémenté SUR la carte (classe
   « card-folded » + ligne de résumé insérée en tête), donc un
   encart terminé se replie aux deux endroits en même temps.
   COMPLÉTION — lue dans les verrous EXISTANTS, rien d'inventé :
   · Boisson / Effort / Électrik / Spectre : le stamp du jour de
     l'axe (axisStamp) — exactement le critère de SAISIE_LOCKS.
     Pour l'Effort, le code ne connaît qu'UN verrou Combat : la
     séance à la salle et l'effort partagent le même stamp (les
     handlers se refusent mutuellement dès qu'il existe) — la
     séance n'a donc pas d'état séparé qui pourrait bloquer le
     repli ; ses Potins du jour rejoignent simplement la ligne
     de résumé quand elle figure au dayLog (cas des procurations
     MJ, où les deux résultats peuvent coexister).
   · Japonais : psyPointageToday() — le même verrou étendu que
     renderSaisieLocks (pointage appli, examen du jour, points MJ).
   · Repas : les trois créneaux matin/midi/soir remplis
     (mealSlotTaken, le verrou S6) ; les actions bonus (snack,
     boisson protéinée, photo, ticket) ne bloquent pas le repli.
   · Sol et Normal : PAS de repli — aucun stamp quotidien ni état
     de complétion unique (Sol = efforts multiples jugés le soir,
     Normal = contacts modifiables + suivi d'énergie sans verrou) :
     il n'y a rien de mécanique à lire, on ne force pas.
   Les lignes de résumé ne reprennent que des résultats DÉJÀ
   présents dans les données du jour (stamps, dayLog, provisoire)
   — aucun texte inventé. */
let cardFoldOpen = {}; // { id de carte: true } — dépliage manuel, session seulement
function cardFoldTodayLog() { const t = todayStr(); return (P.dayLog || []).filter(e => e && e.date === t); }
function eauFoldResult() {
  const s = axisStamp("eau");
  if (!s) return "";
  if (s.label === "Boisson non sucrée") return "Non sucrée (+1)";
  if (s.label.indexOf("Écart") === 0) return "Écart sucré (0)";
  return s.label;
}
function combatFoldResult() {
  const s = axisStamp("combat");
  const gym = cardFoldTodayLog().find(e => e.label === "Séance à la salle");
  const gymPart = gym ? `Séance à la salle terminée${gym.potins ? ` (+${gym.potins} Potins)` : ""}` : null;
  if (!s) return gymPart || "";
  if (s.label === "Séance à la salle") return gymPart || "Séance à la salle terminée";
  const main = s.label === "Aucun effort" ? "Aucun effort" : s.label;
  return gymPart ? `${main} · ${gymPart}` : main;
}
function psyFoldResult() {
  const s = psyPointageToday();
  if (!s) return "";
  if (s.label === "Aucun") return "Aucun aujourd'hui";
  return s.label; // « Étude JLPT (…) », « Examen de la Bibliothèque (x/y) », « Points Psy appliqués par le MJ »…
}
function planteFoldResult() {
  const n = MEAL_SLOTS.filter(sl => mealSlotTaken(sl)).length;
  const pv = P.provisional;
  if (pv && pv.gameDate === todayStr()) return `${n} repas · ${pv.kcalEst} kcal · ${pv.proteinEst} g de protéines`;
  return `${n} repas pointés`;
}
function futurFoldResult(axis) {
  const s = axisStamp(axis);
  const prefix = axis === "electrik" ? "Marche du jour" : "Nuit dernière";
  const e = cardFoldTodayLog().find(x => typeof x.label === "string" && x.label.indexOf(prefix + " — ") === 0);
  const detail = e ? e.label.slice(prefix.length + 3) : (s ? s.label : "");
  return (s && typeof s.pts === "number") ? `${detail} (+${s.pts} pt${s.pts > 1 ? "s" : ""})` : detail;
}
const CARD_FOLDS = [
  { id: "card-plante",   name: "Repas",        done: () => MEAL_SLOTS.every(sl => mealSlotTaken(sl)), result: planteFoldResult },
  { id: "card-eau",      name: "Boisson",      done: () => !!axisStamp("eau"),                        result: eauFoldResult },
  { id: "card-combat",   name: "Effort",       done: () => !!axisStamp("combat"),                     result: combatFoldResult },
  { id: "card-psy",      name: "Japonais",     done: () => !!psyPointageToday(),                      result: psyFoldResult },
  { id: "card-electrik", name: "Marche du jour", done: () => !!axisStamp("electrik"),                 result: () => futurFoldResult("electrik") },
  { id: "card-spectre",  name: "Nuit dernière",  done: () => !!axisStamp("spectre"),                  result: () => futurFoldResult("spectre") }
];
function ensureCardFoldHead(card, cfg) {
  let head = card.querySelector(":scope > .card-fold-head");
  if (head) return head;
  head = document.createElement("button");
  head.type = "button";
  head.className = "card-fold-head";
  head.dataset.cardFold = cfg.id;
  head.hidden = true;
  head.setAttribute("aria-expanded", "false");
  head.innerHTML = `<span class="card-fold-text"></span><span class="card-fold-chev" aria-hidden="true">▸</span>`;
  head.addEventListener("click", () => {
    if (cardFoldOpen[cfg.id]) delete cardFoldOpen[cfg.id];
    else cardFoldOpen[cfg.id] = true;
    renderCardFolds();
  });
  card.insertBefore(head, card.firstChild);
  return head;
}
function renderCardFolds() {
  if (!P) return;
  for (const cfg of CARD_FOLDS) {
    const card = document.getElementById(cfg.id);
    if (!card) continue;
    const head = ensureCardFoldHead(card, cfg);
    const done = cfg.done();
    if (!done) { // journée pas (ou plus) complète : pleine taille, aucun état manuel résiduel
      if (cardFoldOpen[cfg.id]) delete cardFoldOpen[cfg.id];
      head.hidden = true;
      card.classList.remove("card-folded");
      continue;
    }
    const open = !!cardFoldOpen[cfg.id];
    head.hidden = false;
    head.querySelector(".card-fold-text").textContent = `✓ ${cfg.name} — ${cfg.result()}`;
    head.querySelector(".card-fold-chev").textContent = open ? "▾" : "▸";
    head.setAttribute("aria-expanded", open ? "true" : "false");
    card.classList.toggle("card-folded", !open);
  }
}

/* ── Repas : journal du jour + jugement de fin de journée ──
   (refonte demandée par le joueur, 2026-12-01) Les repas/snacks de
   la journée s'ACCUMULENT dans P.meals (journal visible ci-dessous,
   modifiable/supprimable tant que la journée n'est pas close) et
   n'attribuent AUCUN point de jauge immédiat : le calcul Plante (et
   les protéines Combat des photos) se fait sur l'ENSEMBLE de la
   journée, jugé par le MJ en fin de journée — résultats le lendemain
   (carte « Résultats d'hier »). Seuls les Potins de saisie restent
   immédiats — mais PLAFONNÉS (audit d'équilibrage, 2026-12-01,
   voir addMeal). Le MJ suit le journal via player_inputs : « repas »
   (ajout), « repas_photo » (l'image d'une entrée photo, liée par
   mealId — correctif du 2026-12-04), « repas_modif » (portion
   corrigée), « repas_retrait »
   (entrée supprimée, ses Potins de saisie sont repris). */
let mealSeq = 0, editingMealId = null;
/* ── Créneaux repas (refonte S6, 2026-12-05) ──
   Chaque entrée de repas porte un `slot` : matin / midi / soir /
   snack. Pour les photos et tickets envoyés depuis la carte, le
   créneau est déduit de l'heure locale (frontière de journée 04:00 :
   04:00–10:59 matin, 11:00–16:59 midi, 17:00–03:59 soir). */
const MEAL_SLOT_LABEL = { matin: "Matin", midi: "Midi", soir: "Soir", snack: "Snack" };
function currentMealSlot() {
  const h = new Date().getHours();
  if (h >= 4 && h < 11) return "matin";
  if (h >= 11 && h < 17) return "midi";
  return "soir";
}
function mealLabel(m) {
  if (m.mode === "procuration") return m.label || `${MEAL_SLOT_LABEL[m.slot] || "Repas"} — pointé via le chat${m.kcal != null ? ` (≈ ${m.kcal} kcal · ${m.prot != null ? m.prot : "?"} g)` : ""}`;
  if (m.mode === "photo") return "Photo de repas (envoyée au MJ)";
  if (m.mode === "habituel") return `${MEAL_SLOT_LABEL[m.slot] || "Repas"} — ${m.templateLabel || "repas habituel"} (≈ ${m.kcal} kcal · ${m.prot} g)`;
  if (m.mode === "autre") return `${MEAL_SLOT_LABEL[m.slot] || "Repas"} — ${(m.tiles || []).join(", ") || "autre repas"} (${(m.quantite || "Normal").toLowerCase()})`;
  if (m.mode === "rien") return `${MEAL_SLOT_LABEL[m.slot] || "Repas"} — rien mangé`;
  if (m.mode === "proteine") return `Boisson protéinée — ${m.prot} g de protéines`;
  /* anciennes entrées « curseur » (avant la refonte S6) : inchangées */
  return `Repas — ${(m.portion || "").toLowerCase()}${m.satiety ? ", " + m.satiety.toLowerCase() : ""}`;
}
/* ── VERROUILLAGE DES CRÉNEAUX REPAS (demande du joueur, 2026-12-06) ──
   Un créneau (matin / midi / soir) qui porte déjà une entrée pour la
   journée de jeu en cours est VERROUILLÉ : aucun second ajout n'est
   possible, quel que soit le canal (saisie manuelle, photo du repas,
   ticket de caisse, procuration via le chat — toutes les entrées
   vivent dans P.meals, source unique). Le verrou est DÉRIVÉ des
   entrées du jour : supprimer l'entrée du journal déverrouille le
   créneau, et le lendemain (nouvelle journée de jeu, frontière
   04:00) tous les créneaux redeviennent libres d'eux-mêmes. Les
   snacks (slot "snack") et la boisson protéinée (slot null) ne sont
   PAS des créneaux : jamais verrouillés, toujours disponibles. */
const MEAL_SLOTS = ["matin", "midi", "soir"];
function mealSlotTaken(slot) {
  if (!MEAL_SLOTS.includes(slot) || !P || !Array.isArray(P.meals)) return false;
  const t = todayStr();
  return P.meals.some(m => m && m.date === t && m.slot === slot);
}
function mealSlotLockToast(slot) {
  toast(`🔒 Le créneau « ${MEAL_SLOT_LABEL[slot] || slot} » est déjà pointé pour aujourd'hui — retire son entrée du journal des repas si tu veux le remplacer.`);
}
/* État « ✓ pointé » des 3 boutons de créneau de la carte : un créneau
   est pointé dès qu'une entrée du jour porte son slot (photo, ticket
   et « rien mangé » compris) — il est alors aussi VERROUILLÉ
   (bouton désactivé, aucun ajout possible). Rafraîchi à chaque
   rendu du journal. */
function renderMealSlots() {
  const box = $("#meal-slots");
  if (!box || !P) return;
  const today = P.meals.filter(m => m.date === todayStr());
  box.querySelectorAll("[data-meal-slot]").forEach(btn => {
    const done = today.some(m => m.slot === btn.dataset.mealSlot);
    btn.classList.toggle("done", done);
    btn.classList.toggle("locked", done);
    btn.disabled = done; // créneau verrouillé : non cliquable pour AJOUTER (le retrait passe par le journal)
    const sub = btn.querySelector(".meal-slot-sub");
    if (sub) sub.classList.toggle("hidden", !done);
  });
}
/* Plafond quotidien des Potins de saisie des repas (audit
   d'équilibrage, 2026-12-01) : seules les 5 PREMIÈRES entrées de la
   journée de jeu créditent leurs Potins de saisie (+2 curseur /
   +3 photo) — sans plafond, des entrées fictives en nombre
   illimité fermaient des Potins. Au-delà, l'entrée est enregistrée
   normalement (journal du jour, jugement du soir) mais crédite
   0 Potin, et la saisie le signale discrètement. Le compte est
   DÉRIVÉ des entrées du jour déjà au journal (P.meals datées
   todayStr()) : robuste au rechargement, et réinitialisé de
   lui-même au changement de journée (frontière 04:00). Une entrée
   retirée (par le MJ, sur demande de changement) libère sa place,
   ses Potins de saisie étant repris dans la correction.
   addMeal retourne les Potins RÉELLEMENT crédités. */
const MEAL_POTINS_ENTREES_MAX = 5;
function addMeal(entry) {
  /* Verrouillage des créneaux (2026-12-06) : garde au point unique
     d'ajout — un créneau matin/midi/soir déjà rempli aujourd'hui
     refuse TOUT second ajout (renvoie null, rien n'est journalisé,
     aucun Potin n'est crédité). Les appelants affichent le toast de
     verrouillage ; les snacks et la boisson protéinée (slot hors
     MEAL_SLOTS) ne sont jamais refusés. */
  if (mealSlotTaken(entry.slot)) return null;
  entry.id = "m" + Date.now().toString(36) + (mealSeq++);
  entry.date = todayStr();
  entry.at = new Date().toISOString();
  if (P.meals.filter(m => m.date === entry.date).length >= MEAL_POTINS_ENTREES_MAX) entry.potins = 0; // plafond du jour atteint : enregistré, mais 0 Potin de saisie
  entry.label = mealLabel(entry);
  P.meals.push(entry);
  if (entry.potins) addPotins(entry.potins, null); // Potins de saisie : immédiats, eux (dans la limite du plafond)
  /* Contrat guetteur (refonte S6) : « habituel » porte ses valeurs
     EXACTES (kcal/prot du modèle choisi) ; « autre » porte les tuiles
     et la quantité (le MJ estime) ; « rien » vaut 0/0 et ne compte
     pas comme un repas ; la boisson protéinée part sous son propre
     kind `boisson_proteinee` avec le seul grammage (aucun kcal). */
  if (entry.mode === "proteine") {
    logInput("boisson_proteinee", { mealId: entry.id, prot: entry.prot, potins: entry.potins });
  } else {
    logInput("repas", { mealId: entry.id, mode: entry.mode, slot: entry.slot || null, template: entry.template || null, kcal: entry.kcal != null ? entry.kcal : null, prot: entry.prot != null ? entry.prot : null, tiles: entry.tiles || null, quantite: entry.quantite || null, portion: entry.portion || null, satiety: entry.satiety || null, junk: entry.junk != null ? !!entry.junk : null, potins: entry.potins });
  }
  save(); renderDayLog(); renderMealJournal();
  return entry.potins;
}
/* RETRAIT D'UN REPAS (refonte du 2026-12-06, décision du joueur) :
   la croix de suppression du journal a DISPARU — on ne supprime
   plus un repas par un toucher (trop facile de se tromper). Le
   retrait passe désormais par la carte « Demander un changement
   au Maître du Jeu » (bas de la Pointeuse, input `demande_mj`) :
   le MJ retire l'entrée côté base, pose le tombstone
   `mealsDeleted` (l'adoption retire alors l'entrée ici et le
   créneau se déverrouille) et journalise le `repas_retrait`. */
function editMealPortion(id, cran) {
  const m = P.meals.find(x => x.id === id && x.date === todayStr());
  if (!m || m.mode !== "curseur") return;
  m.cran = cran; m.portion = PORTIONS[cran]; m.label = mealLabel(m);
  editingMealId = null;
  logInput("repas_modif", { mealId: id, portion: m.portion });
  save(); renderMealJournal();
}
/* Journal des repas DÉROULABLE (demande du joueur, 2026-12-06) :
   même patron que le Score provisoire et les Tickets — FERMÉ par
   défaut (une ligne de résumé : nombre de repas notés + total kcal),
   le détail (modification des portions) se déroule au toucher. État
   de session seulement, remis à fermé à chaque ouverture de
   l'écran des saisies (voir showScreen). */
let mealJournalFoldOpen = false;
function renderMealJournal() {
  const el = $("#meal-journal");
  if (!el || !P) return;
  const items = P.meals.filter(m => m.date === todayStr());
  const sumEl = $("#meal-journal-summary");
  if (sumEl) {
    const repas = items.filter(m => m.slot === "matin" || m.slot === "midi" || m.slot === "soir").length;
    const kcalTot = items.reduce((s, m) => s + (m.kcal || 0), 0);
    sumEl.innerHTML = `<button type="button" class="ticket-fold-head" data-mealjournal-fold aria-expanded="${mealJournalFoldOpen ? "true" : "false"}">
      <span class="exam-fold-chev" aria-hidden="true">${mealJournalFoldOpen ? "▾" : "▸"}</span>
      <span>${items.length ? `${repas} repas noté${repas > 1 ? "s" : ""} · ${kcalTot} kcal` : "Aucun repas noté pour l'instant aujourd'hui"}</span>
    </button>`;
    const foldBtn = sumEl.querySelector("[data-mealjournal-fold]");
    if (foldBtn) foldBtn.addEventListener("click", () => { mealJournalFoldOpen = !mealJournalFoldOpen; renderMealJournal(); });
  }
  const bodyEl = $("#meal-journal-body");
  if (bodyEl) bodyEl.hidden = !mealJournalFoldOpen;
  el.innerHTML = items.length ? items.map(m => `
    <li class="meal-row">
      <span class="meal-label">${m.label || mealLabel(m)}</span>
      <span class="meal-actions">
        ${m.junk === true ? `<span class="meal-junk-badge" title="Snack déclaré junk food — tracé comme écart, sans sanction de points">Écart</span>` : ""}
        ${m.source === "procuration" ? `<span class="meal-src" title="Pointé par procuration via le chat Muse">via le chat</span>` : ""}
        ${m.potins ? `<span class="dl-potins">+${m.potins} ${icon("potins")}</span>` : ""}
        ${m.mode === "curseur" ? `<button class="meal-btn" data-meal-edit="${m.id}" title="Corriger la portion">✎</button>` : ""}
      </span>
      ${editingMealId === m.id ? `<span class="meal-edit-row">${[1, 2, 3, 4, 5].map(c => `<button class="meal-portion${c === m.cran ? " selected" : ""}" data-meal-portion="${m.id}:${c}">${PORTIONS[c]}</button>`).join("")}</span>` : ""}
      ${Array.isArray(m.items) && m.items.length ? `<span class="meal-detail"><ul class="ticket-items">${m.items.map(it => `<li><span>${bcEsc(it && it.name || "")}</span><span class="ticket-nums">${it && it.kcal != null ? it.kcal + " kcal" : ""}${it && it.prot != null ? " · " + it.prot + " g de protéines" : ""}</span></li>`).join("")}</ul></span>` : ""}
    </li>`).join("")
    : `<li class="day-log-empty">Aucun repas noté pour l'instant aujourd'hui.</li>`;
  renderMealSlots(); // l'état « ✓ pointé » des créneaux suit le journal du jour
  renderTickets(); // la zone « Tickets de caisse » vit dans la même carte Repas : elle suit les mêmes rafraîchissements (saisies, lieux, adoption)
}
$("#meal-journal").addEventListener("click", e => {
  /* Plus de suppression directe (2026-12-06) : le retrait d'une
     entrée passe par la carte « Demander un changement au MJ ». */
  const ed = e.target.closest("[data-meal-edit]");
  if (ed) { editingMealId = editingMealId === ed.dataset.mealEdit ? null : ed.dataset.mealEdit; renderMealJournal(); return; }
  const po = e.target.closest("[data-meal-portion]");
  if (po) { const [id, cran] = po.dataset.mealPortion.split(":"); editMealPortion(id, +cran); }
});

/* ── Score provisoire (estimations du MJ en cours de journée) ──
   Le MJ écrit P.provisional au fil des repas (player_state) :
   {gameDate, kcalEst, proteinEst, mealsCount, updatedAt}. L'appli
   affiche les calories cumulées vs la cible, la bande Plante
   provisoire correspondante et les protéines — toujours étiqueté
   provisoire : le jugement définitif tombe le lendemain matin.
   Provisional absent ou d'une autre journée de jeu → état neutre. */
const KCAL_TARGET = 2400;
/* Bande Plante UNILATÉRALE (correction du joueur, 2026-12-02) : seul
   l'EXCÈS est sanctionné — un total inférieur ou égal à la cible
   (+10 %) vaut 5 points, le manque n'est jamais un écart. L'écart est
   donc SIGNÉ : (kcal − cible) / cible ; ≤ +10 % → 5 ; +10–20 % → 3 ;
   +20–30 % → 1 ; au-delà → 0. Même règle que le jugement définitif
   du guetteur MJ (ADN §16, 2026-12-02 09:07). */
function planteBand(kcal) {
  const ecart = (kcal - KCAL_TARGET) / KCAL_TARGET;
  return ecart <= .10 ? 5 : ecart <= .20 ? 3 : ecart <= .30 ? 1 : 0;
}
/* Bloc « Score provisoire » DÉROULABLE (demande du joueur,
   2026-12-06) : même patron que la section « Tickets de caisse du
   jour » — REPLIÉ par défaut (une seule ligne de synthèse :
   calories estimées + points de bande), le bouton « Détail »
   déroule l'explication complète. État de session seulement,
   remis à replié à chaque ouverture de l'écran des saisies
   (voir showScreen, comme ticketsFoldOpen). */
let provisionalFoldOpen = false;
function renderProvisional() {
  const el = $("#provisional-body");
  if (!el || !P) return;
  const pv = P.provisional;
  if (!pv || pv.gameDate !== todayStr()) {
    el.innerHTML = `<p class="card-note">Aucun repas pointé pour l'instant — le MJ estimera ta journée au fil de tes repas.</p>`;
    return;
  }
  el.innerHTML = `
    <div class="prov-head">
      <p class="prov-line prov-summary">${icon("flame")} <strong>${pv.kcalEst} / ${KCAL_TARGET} kcal</strong> · <strong>${planteBand(pv.kcalEst)} point(s)</strong></p>
      <button type="button" class="prov-fold-btn" data-prov-fold aria-expanded="${provisionalFoldOpen ? "true" : "false"}">Détail <span class="exam-fold-chev" aria-hidden="true">${provisionalFoldOpen ? "▾" : "▸"}</span></button>
    </div>
    <div class="prov-detail"${provisionalFoldOpen ? "" : " hidden"}>
      <p class="prov-line">${icon("miracle-seed")} Bande Plante provisoire : <strong>${planteBand(pv.kcalEst)} point(s)</strong> <span class="prov-sub">(cible ou moins → 5 · excès +10–20 % → 3 · +20–30 % → 1 · au-delà → 0)</span></p>
      <p class="prov-line">${icon("protein")} Protéines estimées : <strong>${pv.proteinEst} g</strong> <span class="prov-sub">(${pv.mealsCount} repas pris en compte)</span></p>
      <p class="card-note prov-note">Score provisoire — jugement définitif demain matin.</p>
    </div>`;
  const foldBtn = el.querySelector("[data-prov-fold]");
  if (foldBtn) foldBtn.addEventListener("click", () => { provisionalFoldOpen = !provisionalFoldOpen; renderProvisional(); });
}

/* ── Fenêtre de pointage manuel d'un créneau (refonte S6) ──
   Feuille du bas branchée au bouton Retour système comme tous les
   overlays (MutationObserver + BP_OVERLAY_CLOSE_BTN). Deux vues :
   « habituels » (les repas types du créneau, valeurs affichées et
   appliquées telles quelles par le MJ) et « autre » (l'assiette en
   tuiles : sélection multiple + quantité). « Rien mangé » valide le
   créneau à 0. Le snack ouvre directement la vue tuiles. */
const MEAL_TEMPLATES = {
  matin: [
    { id: "matin-habituel", label: "Petit-déjeuner habituel", kcal: 300, prot: 25 },
    { id: "matin-maison", label: "Petit-déjeuner maison", kcal: 450, prot: 20 },
    { id: "matin-copieux", label: "Petit-déjeuner copieux", kcal: 600, prot: 30 }
  ],
  midi: [
    { id: "midi-resto", label: "Déjeuner resto", kcal: 850, prot: 55 },
    { id: "midi-bento", label: "Bento konbini", kcal: 700, prot: 30 },
    { id: "midi-maison", label: "Déjeuner maison", kcal: 750, prot: 45 },
    { id: "midi-fastfood", label: "Fast-food", kcal: 1100, prot: 40 }
  ],
  soir: [
    { id: "soir-maison", label: "Dîner maison", kcal: 800, prot: 45 },
    { id: "soir-resto", label: "Dîner resto", kcal: 950, prot: 50 },
    { id: "soir-konbini", label: "Dîner konbini", kcal: 650, prot: 30 },
    { id: "soir-fete", label: "Repas de fête", kcal: 1400, prot: 60 }
  ]
};
const MEAL_TILES = ["Viande", "Poisson", "Œuf", "Fromage / laitage", "Riz / pâtes", "Pain", "Légumes", "Plat tout prêt", "Dessert"];
const MEAL_QUANTITES = ["Petit", "Normal", "Copieux"];
let mealOverlayCtx = null; // { slot, view: "habituels"|"autre", tiles: Set, quantite }
function closeMealOverlay() { $("#meal-overlay").classList.add("hidden"); mealOverlayCtx = null; }
$("#btn-close-meal").addEventListener("click", closeMealOverlay);
function openMealOverlay(slot, view) {
  /* Verrouillage des créneaux (2026-12-06) : un créneau déjà pointé
     n'ouvre même plus sa feuille de saisie (le bouton est désactivé,
     ceci est la garde si l'état du bouton était contourné). Le
     snack n'est pas un créneau : toujours ouvrable. */
  if (mealSlotTaken(slot)) { mealSlotLockToast(slot); return; }
  mealOverlayCtx = { slot, view: view || "habituels", tiles: new Set(), quantite: "Normal", junk: false };
  renderMealOverlay();
  $("#meal-overlay").classList.remove("hidden");
}
function renderMealOverlay() {
  const ctx = mealOverlayCtx;
  if (!ctx) return;
  const title = $("#meal-overlay-title"), body = $("#meal-overlay-body");
  const slotName = MEAL_SLOT_LABEL[ctx.slot] || "Repas";
  if (ctx.view === "autre") {
    title.innerHTML = `<img class="pix-icon" src="assets/icons/plate.png" alt="" aria-hidden="true"> ${slotName} — autre repas`;
    body.innerHTML = `
      ${ctx.slot !== "snack" ? `<button class="meal-back" id="meal-ov-back">← Retour aux repas habituels</button>` : ""}
      <span class="meal-instr">Touche tout ce qu'il y avait dans ce repas :</span>
      <div class="meal-tiles">${MEAL_TILES.map(t => `<button class="meal-tile${ctx.tiles.has(t) ? " selected" : ""}" data-meal-tile="${t}">${t}</button>`).join("")}</div>
      <div class="chip-row"><span class="chip-row-label">Quantité :</span>${MEAL_QUANTITES.map(q => `<button class="chip${ctx.quantite === q ? " selected" : ""}" data-meal-quantite="${q}">${q}</button>`).join("")}</div>
      ${ctx.slot === "snack" ? `<div class="chip-row"><span class="chip-row-label">Type :</span><button class="chip${!ctx.junk ? " selected" : ""}" data-meal-junk="0">Snack</button><button class="chip chip-junk${ctx.junk ? " selected" : ""}" data-meal-junk="1">Junk food</button></div>
      <span class="meal-instr meal-junk-note">Fritures, snacks industriels, sucreries… : la junk food est tracée comme un écart dans ton historique, sans aucune sanction de points.</span>` : ""}
      <button class="action-btn meal-stamp" id="meal-ov-stamp">Tamponner ce repas</button>`;
    const back = $("#meal-ov-back");
    if (back) back.addEventListener("click", () => { ctx.view = "habituels"; renderMealOverlay(); });
    body.querySelectorAll("[data-meal-tile]").forEach(b => b.addEventListener("click", () => {
      const t = b.dataset.mealTile;
      if (ctx.tiles.has(t)) ctx.tiles.delete(t); else ctx.tiles.add(t);
      b.classList.toggle("selected", ctx.tiles.has(t));
    }));
    body.querySelectorAll("[data-meal-quantite]").forEach(b => b.addEventListener("click", () => {
      ctx.quantite = b.dataset.mealQuantite;
      body.querySelectorAll("[data-meal-quantite]").forEach(x => x.classList.toggle("selected", x === b));
    }));
    /* Bascule junk food (snack seulement, 2026-12-06) : « Snack »
       par défaut — le geste reste aussi court qu'avant ; un toucher
       de plus déclare l'écart. Le drapeau ne change AUCUN point :
       les calories du snack comptent déjà dans le total du jour. */
    body.querySelectorAll("[data-meal-junk]").forEach(b => b.addEventListener("click", () => {
      ctx.junk = b.dataset.mealJunk === "1";
      body.querySelectorAll("[data-meal-junk]").forEach(x => x.classList.toggle("selected", x === b));
    }));
    $("#meal-ov-stamp").addEventListener("click", () => {
      if (!ctx.tiles.size) { toast("🍽️ Touche au moins un aliment de l'assiette — ou « Rien mangé » si le repas est sauté."); return; }
      const credit = addMeal({ mode: "autre", slot: ctx.slot, tiles: [...ctx.tiles], quantite: ctx.quantite, junk: ctx.slot === "snack" ? !!ctx.junk : undefined, potins: 2 });
      closeMealOverlay();
      if (credit === null) { mealSlotLockToast(ctx.slot); return; } // créneau verrouillé entre l'ouverture et le tamponnage
      toast(credit
        ? "🍽️ Repas noté au journal du jour. Le score sera jugé ce soir sur l'ensemble de la journée — résultat demain matin."
        : "🍽️ Repas noté au journal du jour — Potins de saisie épuisés pour aujourd'hui (5 entrées max) : il comptera quand même pour le jugement de ce soir.");
    });
    return;
  }
  title.innerHTML = `<img class="pix-icon" src="assets/icons/plate.png" alt="" aria-hidden="true"> ${slotName} — pointage manuel`;
  body.innerHTML = `
    ${(MEAL_TEMPLATES[ctx.slot] || []).map(t => `<button class="meal-rowbtn" data-meal-template="${t.id}"><span>${t.label}</span><span class="meal-est">≈ ${t.kcal} kcal · ${t.prot} g de protéines</span></button>`).join("")}
    <button class="meal-rowbtn meal-autre" id="meal-ov-autre">Autre repas…</button>
    <button class="meal-rien" id="meal-ov-rien">Rien mangé</button>`;
  body.querySelectorAll("[data-meal-template]").forEach(b => b.addEventListener("click", () => {
    const t = (MEAL_TEMPLATES[ctx.slot] || []).find(x => x.id === b.dataset.mealTemplate);
    if (!t) return;
    const credit = addMeal({ mode: "habituel", slot: ctx.slot, template: t.id, templateLabel: t.label, kcal: t.kcal, prot: t.prot, potins: 2 });
    closeMealOverlay();
    if (credit === null) { mealSlotLockToast(ctx.slot); return; } // créneau verrouillé entre l'ouverture et le tamponnage
    toast(credit
      ? "🍽️ Repas noté au journal du jour. Le score sera jugé ce soir sur l'ensemble de la journée — résultat demain matin."
      : "🍽️ Repas noté au journal du jour — Potins de saisie épuisés pour aujourd'hui (5 entrées max) : il comptera quand même pour le jugement de ce soir.");
  }));
  $("#meal-ov-autre").addEventListener("click", () => { ctx.view = "autre"; renderMealOverlay(); });
  $("#meal-ov-rien").addEventListener("click", () => {
    const credit = addMeal({ mode: "rien", slot: ctx.slot, kcal: 0, prot: 0, potins: 0 });
    closeMealOverlay();
    if (credit === null) { mealSlotLockToast(ctx.slot); return; } // créneau verrouillé entre l'ouverture et le tamponnage
    toast("🍽️ Créneau noté « rien mangé » — il compte comme pointé, sans aucun jugement.");
  });
}
$$("#meal-slots [data-meal-slot]").forEach(b => b.addEventListener("click", () => {
  if (mealSlotTaken(b.dataset.mealSlot)) { mealSlotLockToast(b.dataset.mealSlot); return; } // bouton normalement désactivé par renderMealSlots — garde d'accès direct
  openMealOverlay(b.dataset.mealSlot, "habituels");
}));
$("#btn-meal-snack").addEventListener("click", () => openMealOverlay("snack", "autre"));
/* ── Boisson protéinée : le grammage seul (correction définitive du
   joueur, 2026-12-05) — pas de valeur fixe, pas de calories saisies :
   une puce de protéines, un toucher, c'est pointé. Plusieurs par
   jour possibles ; l'entrée se retire du journal comme les repas
   (repas_retrait). Le MJ ajoute les protéines exactement et estime
   les calories (≈ 6 kcal par gramme de protéine). Jamais proscrite. */
$("#btn-meal-protein").addEventListener("click", () => { $("#protein-overlay").classList.remove("hidden"); });
$("#btn-close-protein").addEventListener("click", () => { $("#protein-overlay").classList.add("hidden"); });
$$("#protein-chips [data-prot]").forEach(b => b.addEventListener("click", () => {
  const prot = +b.dataset.prot;
  const credit = addMeal({ mode: "proteine", slot: null, prot, potins: 1 });
  $("#protein-overlay").classList.add("hidden");
  toast(credit
    ? `🥤 Boisson protéinée pointée — ${prot} g de protéines ajoutés à ta journée.`
    : `🥤 Boisson protéinée notée — ${prot} g de protéines (Potins de saisie épuisés pour aujourd'hui, 5 entrées max).`);
}));
/* Photo de repas : la photo part RÉELLEMENT au MJ (correctif du
   2026-12-04 — avant, le handler créait l'entrée et affichait
   « Photo reçue ! » sans jamais lire ni transmettre le fichier :
   le joueur croyait sa photo envoyée, elle n'arrivait nulle part).
   Même patron que le ticket de caisse : redimensionnement via
   resizeImageToDataUrl (canvas, max 1200 px, JPEG q≈0,8), PUIS
   seulement si la lecture réussit : addMeal crée l'entrée (son id,
   généré en interne, est relu sur l'objet passé par référence) et
   un input `repas_photo` { mealId, photoDataUrl, at } part au MJ,
   qui estime la photo comme un pointage repas par photo. Si la
   lecture échoue : aucune entrée, aucun input, toast honnête. */
$("#meal-photo").addEventListener("change", async e => {
  const file = e.target.files && e.target.files.length ? e.target.files[0] : null;
  e.target.value = "";
  if (!file) return;
  let dataUrl;
  try { dataUrl = await resizeImageToDataUrl(file, 1200, 0.8); }
  catch (err) { toast("📷 La photo n'a pas pu être envoyée — réessaie, ou envoie-la directement dans le chat."); return; }
  /* Verrouillage des créneaux (2026-12-06) : le créneau déduit de
     l'heure est déjà rempli → la photo est REFUSÉE (aucune entrée,
     aucun input) ; le contrôle vient APRÈS la lecture de l'image
     pour qu'un fichier illisible garde son toast d'erreur propre. */
  const photoSlot = currentMealSlot();
  if (mealSlotTaken(photoSlot)) { mealSlotLockToast(photoSlot); return; }
  const entry = { mode: "photo", slot: photoSlot, portion: null, cran: null, satiety: null, potins: 3 };
  const credit = addMeal(entry);
  if (credit === null) { mealSlotLockToast(photoSlot); return; }
  logInput("repas_photo", { mealId: entry.id, photoDataUrl: dataUrl, at: entry.at });
  toast(credit
    ? "📷 Photo reçue ! Elle rejoint le journal du jour : le MJ l'estimera pour le score provisoire, puis pour le jugement de fin de journée."
    : "📷 Photo reçue et notée au journal du jour — Potins de saisie épuisés pour aujourd'hui (5 entrées max) : le MJ l'estimera quand même pour le jugement de ce soir.");
});

/* ── Ticket de caisse = repas complet (demande du joueur, 2026-12-02) ──
   Pour les repas achetés (konbini notamment), le joueur envoie la
   photo de son TICKET DE CAISSE depuis la carte Repas (le même
   panneau, visible aux Jardins comme à la Pointeuse) : l'appli
   redimensionne l'image (canvas, max 1200 px de large, JPEG q≈0,8),
   journalise UN input `ticket_repas` { ticketId, photoDataUrl, at }
   via logInput (donc la file d'attente hors-ligne habituelle) et
   ajoute une entrée { id, at, status:"pending" } à P.tickets.
   Le MJ lit le ticket, recherche les valeurs des produits et
   complète l'entrée EN PLACE : status "done" + result { items:
   [{name,kcal,prot}], totalKcal, totalProt, estimated, note }, ou
   status "unreadable" (+ note). C'est le MJ qui applique alors le
   provisoire et le jugement du soir : l'envoi ne crédite AUCUN Potin
   et n'ajoute RIEN au provisoire côté appli. L'appli ne fait que
   lire/afficher les tickets du jour de jeu courant (renderTickets) —
   aucun calcul nutritionnel côté appli. */
let ticketSeq = 0;
function resizeImageToDataUrl(file, maxW, quality) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, (maxW || 1200) / (img.naturalWidth || maxW || 1200));
        const w = Math.max(1, Math.round((img.naturalWidth || maxW || 1200) * scale));
        const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
        const cv = document.createElement("canvas");
        cv.width = w; cv.height = h;
        cv.getContext("2d").drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve(cv.toDataURL("image/jpeg", quality || 0.8));
      } catch (err) { URL.revokeObjectURL(url); reject(err); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("image illisible")); };
    img.src = url;
  });
}
async function sendMealTicket(file) {
  if (!file) return;
  let dataUrl;
  try { dataUrl = await resizeImageToDataUrl(file, 1200, 0.8); }
  catch (e) { toast("🧾 Cette image n'a pas pu être lue — réessaie avec une autre photo du ticket."); return; }
  /* Verrouillage des créneaux (2026-12-06) : un ticket vaut repas
     du créneau déduit de l'heure — si ce créneau est déjà rempli,
     l'envoi est REFUSÉ (aucun input, aucune entrée P.tickets) pour
     ne jamais compter le même repas deux fois. Le MJ, en traitant
     un ticket accepté, écrit l'entrée partagée du créneau dans
     P.meals (voir INFRA.md) : c'est elle qui verrouille ensuite. */
  const ticketSlot = currentMealSlot();
  if (mealSlotTaken(ticketSlot)) { mealSlotLockToast(ticketSlot); return; }
  const ticketId = "t" + Date.now().toString(36) + (ticketSeq++) + Math.random().toString(36).slice(2, 6);
  const at = new Date().toISOString();
  logInput("ticket_repas", { ticketId, photoDataUrl: dataUrl, at });
  if (!Array.isArray(P.tickets)) P.tickets = [];
  P.tickets.push({ id: ticketId, at, status: "pending" });
  save();
  renderTickets();
  toast("🧾 Ticket envoyé ! Le MJ lit les produits et calcule les calories et protéines — le résultat s'affichera ici.");
}
$("#meal-ticket-photo").addEventListener("change", e => {
  if (!e.target.files || !e.target.files.length) return;
  sendMealTicket(e.target.files[0]);
  e.target.value = "";
});
/* Section « Tickets de caisse du jour » REPLIABLE (demande du
   joueur, 2026-12-05) : repliée par défaut à l'ouverture de
   l'écran des saisies, dépliée en un toucher — même principe que
   le corrigé d'examen repliable à la Bibliothèque. État
   d'affichage de session seulement : aucune écriture en base,
   aucun input ; le contenu des cartes ne change pas. */
let ticketsFoldOpen = false;
function renderTickets() {
  const el = $("#ticket-zone");
  if (!el || !P) return;
  const today = todayStr();
  const list = (Array.isArray(P.tickets) ? P.tickets : [])
    .filter(t => t && t.at && gameDateOf(Date.parse(t.at)) === today);
  if (!list.length) { el.innerHTML = ""; return; }
  el.innerHTML = `<div class="ticket-list">
    <button type="button" class="ticket-fold-head" data-ticket-fold aria-expanded="${ticketsFoldOpen ? "true" : "false"}">
      <span class="exam-fold-chev" aria-hidden="true">${ticketsFoldOpen ? "▾" : "▸"}</span>
      <span class="ticket-title">🧾 Tickets de caisse du jour</span>
      <span class="ticket-count">${list.length} ticket${list.length > 1 ? "s" : ""}</span>
    </button>
    <div class="ticket-fold-body"${ticketsFoldOpen ? "" : " hidden"}>
    ${list.map(t => {
      if (t.status === "done" && t.result) {
        const r = t.result;
        const items = Array.isArray(r.items) ? r.items : [];
        return `<div class="ticket-card done">
          ${items.length ? `<ul class="ticket-items">${items.map(it => `<li><span>${bcEsc(it.name || "")}</span><span class="ticket-nums">${it.kcal != null ? it.kcal + " kcal" : ""}${it.prot != null ? " · " + it.prot + " g de protéines" : ""}</span></li>`).join("")}</ul>` : ""}
          <p class="ticket-total">Total du ticket : <strong>${r.totalKcal != null ? r.totalKcal : "?"} kcal</strong> · <strong>${r.totalProt != null ? r.totalProt : "?"} g de protéines</strong>${r.estimated ? ` <span class="ticket-est">(valeurs estimées)</span>` : ""}</p>
          ${r.note ? `<p class="card-note">${bcEsc(r.note)}</p>` : ""}
        </div>`;
      }
      if (t.status === "unreadable") {
        return `<div class="ticket-card unreadable"><p>🧾 ${bcEsc((t.result && t.result.note) || t.note || "Ticket illisible — le MJ n'a pas pu le déchiffrer. Renvoie une photo plus nette (bien à plat, bien éclairée), ou la photo du repas.")}</p></div>`;
      }
      return `<div class="ticket-card pending"><p>🧾 Ticket envoyé — le MJ calcule les calories et protéines…</p></div>`;
    }).join("")}
    </div>
  </div>`;
  const foldBtn = el.querySelector("[data-ticket-fold]");
  if (foldBtn) foldBtn.addEventListener("click", () => { ticketsFoldOpen = !ticketsFoldOpen; renderTickets(); });
}
/* Boisson : DEUX boutons seulement (simplification demandée par le
   joueur, 2026-12-01, qui remplace l'ancienne grille détaillée).
   « Boisson non sucrée » = le pointage à points habituel (+1 Eau).
   « Écart — boisson sucrée » = 0 point d'affinité, AUCUN message
   culpabilisant, mais le pointage du jour est consommé exactement
   comme l'autre et le Potin de saisie est crédité (déclarer un
   écart compte). Le log player_inputs distingue les deux cas sans
   ambiguïté pour le jugement MJ : data.drink (libellé complet) +
   data.sweet (booléen) + data.eau (1 ou 0). */
$$("#drink-grid .drink-btn").forEach(b => b.addEventListener("click", () => {
  if (axisStamp("eau")) return; // déjà pointé aujourd'hui : carte verrouillée
  const sweet = b.dataset.sweet === "1";
  if (!sweet) addGauge("eau", 1, `Boisson : ${b.dataset.drink}`);
  addPotins(1, null); P.dayLog.push({ date: todayStr(), label: b.dataset.drink, potins: 1 });
  logInput("boisson", { drink: b.dataset.drink, sweet, eau: sweet ? 0 : 1, potins: 1 });
  stampAxis("eau", b.dataset.drink);
  save(); renderDayLog(); renderSaisieLocks();
  toast(sweet ? "🧃 Écart noté par Okuba — 0 point Eau, aucun commentaire. Déclarer un écart compte aussi." : "💧 Boisson non sucrée — +1 point Eau. La source te remercie.");
}));
$$("#effort-row .effort-btn").forEach(b => b.addEventListener("click", () => {
  $$("#effort-row .effort-btn").forEach(x => x.classList.remove("selected"));
  b.classList.add("selected"); selEffort = +b.dataset.effort;
  $("#btn-effort").disabled = false;
}));
$("#btn-effort").addEventListener("click", () => {
  if (!selEffort || axisStamp("combat")) return;
  let pts = selEffort + ((selFeeling === "Dur" || selFeeling === "Épuisant") ? 1 : 0);
  const label = `Effort ${["", "léger", "moyen", "gros"][selEffort]}${selFeeling ? " (" + selFeeling.toLowerCase() + ")" : ""}`;
  addGauge("combat", pts, `Effort (${["", "léger", "moyen", "gros"][selEffort]}${selFeeling ? ", ressenti " + selFeeling.toLowerCase() : ""})`);
  addPotins(3, null); P.dayLog.push({ date: todayStr(), label: "Pointage d'effort", potins: 3 });
  logInput("effort", { niveau: selEffort, ressenti: selFeeling, points: pts, potins: 3 });
  stampAxis("combat", label);
  save(); renderDayLog(); renderSaisieLocks();
  toast("💪 Effort tamponné. Machoc hoche la tête depuis le dojo.");
});
$("#btn-effort-none").addEventListener("click", () => {
  if (axisStamp("combat")) return; // consomme le pointage du jour, comme les autres
  stampAxis("combat", "Aucun effort");
  addPotins(1, null); P.dayLog.push({ date: todayStr(), label: "Effort : aucun aujourd'hui", potins: 1 });
  logInput("effort", { aucun: true, potins: 1 });
  save(); renderDayLog(); renderSaisieLocks();
  toast("🚶 Aucun effort aujourd'hui — pointé par Okuba. Le repos fait partie de l'entraînement.");
});
/* ── Prix de la séance à la salle : COMPTE À REBOURS (décision du
   joueur, 2026-12-01 — remplace la prime fixe de +100 Potins) ──
   Motivation par la perte : le joueur VOIT les Potins filer chaque
   jour sans séance, et fonce à la salle avant que le prix ne touche
   le plancher. Le prix démarre à 60, chute de 10 par journée de jeu
   écoulée sans séance, plancher 40 — états possibles : 60, 50, 40.
   Calcul DÉTERMINISTE depuis les dates (aucun compteur qui dérive) :
     prix(jour) = min(60, max(40, 60 − 10 × journées écoulées
                  depuis la journée ANCRE))
   Ancre : la journée de la dernière séance (P.lastGymDate, posée à
   la déclaration — déclarer une séance redémarre donc le compte à
   rebours : le jour même vaut 60, le lendemain 50, puis 40). Tant
   qu'aucune séance n'a été déclarée, l'ancre est P.gymCountdownStart,
   posée et persistée au premier calcul du prix (le compte à rebours
   démarre ce jour-là à 60). Le filet d'adoption (syncPlayerFromMJ)
   garantit que l'ancre la plus récente gagne toujours : une adoption
   ne peut jamais restaurer un prix plus élevé que l'historique local.
   INCHANGÉS : le pré-crédit Combat de la séance (+3), le verrou
   mutuel Effort/Salle (stamp combat, une déclaration par jour). */
const GYM_PRIX_MAX = 60, GYM_PRIX_MIN = 40, GYM_PRIX_PAS = 10;
function gameDayDiff(a, b) { // journées de jeu écoulées de a à b (dates « YYYY-MM-DD », lues en UTC)
  const pa = Date.parse(a), pb = Date.parse(b);
  if (isNaN(pa) || isNaN(pb)) return 0;
  return Math.round((pb - pa) / 86400000);
}
function gymAnchor() {
  if (P.lastGymDate) return P.lastGymDate;
  if (!P.gymCountdownStart) { P.gymCountdownStart = todayStr(); save(); } // premier calcul : le compte à rebours démarre aujourd'hui
  return P.gymCountdownStart;
}
function gymPrice() {
  const jours = Math.max(0, gameDayDiff(gymAnchor(), todayStr()));
  return Math.min(GYM_PRIX_MAX, Math.max(GYM_PRIX_MIN, GYM_PRIX_MAX - GYM_PRIX_PAS * jours));
}
function renderGymPrice() {
  const btn = $("#btn-gym");
  if (!btn || !P) return;
  const prix = gymPrice();
  const bonus = btn.querySelector(".gym-bonus");
  if (bonus) bonus.textContent = `+${prix} Potins`;
  const note = $("#gym-countdown-note");
  if (note) {
    note.classList.toggle("hidden", prix >= GYM_PRIX_MAX);
    if (prix < GYM_PRIX_MAX) note.textContent = `⏳ −${GYM_PRIX_PAS} Potins par jour sans séance (plancher ${GYM_PRIX_MIN}) — le prix repart à ${GYM_PRIX_MAX} dès la prochaine séance.`;
  }
}
$("#btn-gym").addEventListener("click", () => {
  if (axisStamp("combat")) return; // l'effort du jour est déjà pointé
  if (P.lastGymDate === todayStr()) { toast("🏋️ Séance déjà tamponnée aujourd'hui. Okuba a rangé le tampon de la salle."); return; }
  const prix = gymPrice(); // prix du jour, calculé AVANT de reposer l'ancre
  P.lastGymDate = todayStr(); // la déclaration redémarre le compte à rebours
  addGauge("combat", 3, "Séance à la salle");
  addPotins(prix, null); P.dayLog.push({ date: todayStr(), label: "Séance à la salle", potins: prix });
  logInput("salle", { combat: 3, potins: prix }); // le montant RÉELLEMENT crédité, pour la comptabilité des paliers du MJ
  stampAxis("combat", "Séance à la salle");
  save(); renderDayLog(); renderSaisieLocks();
  toast(`🏋️ +${prix} Potins ! Le compte à rebours de la salle repart à ${GYM_PRIX_MAX}. Le Bazar t'attend…`, 5000);
});
/* ── Point UNIQUE d'enregistrement d'un pointage Psy ──
   Les deux boutons de la carte Japonais (« J'ai étudié » et
   « Aucun aujourd'hui ») passent par ici — et c'est le SEUL endroit
   où un input « etude » est créé. GARDE CÔTÉ DONNÉES (correctif du
   joueur, 2026-12-01) : si la journée porte déjà un pointage Psy,
   quelle qu'en soit la source (psyPointageToday : pointage appli,
   examen de la Bibliothèque du jour, points appliqués par le MJ),
   le second pointage est REFUSÉ — rien n'est journalisé, aucun
   point de jauge ni Potin n'est crédité, aucun stamp n'est posé —
   même si l'interface était contournée (bouton réactivé de force,
   appel direct…). Renvoie true si le pointage a été enregistré. */
function recordPsyPointage(opts) {
  if (psyPointageToday()) return false; // déjà pointé aujourd'hui : refusé
  if (opts.aucun) {
    stampAxis("psy", "Aucun");
    addPotins(1, null); P.dayLog.push({ date: todayStr(), label: "Japonais : aucun aujourd'hui", potins: 1 });
    logInput("etude", { aucun: true, potins: 1 });
    save(); renderDayLog(); renderSaisieLocks();
    toast("📚 Pas de japonais aujourd'hui — pointé. Tarsal garde la bibliothèque au chaud pour demain.");
  } else {
    const label = `Étude JLPT${opts.confidence ? " (" + opts.confidence.toLowerCase() + ")" : ""}`;
    addGauge("psy", 2, label);
    addPotins(2, null); P.dayLog.push({ date: todayStr(), label: "Pointage d'étude", potins: 2 });
    logInput("etude", { confidence: opts.confidence, psy: 2, potins: 2 });
    stampAxis("psy", label);
    save(); renderDayLog(); renderSaisieLocks();
    toast("📚 Étude tamponnée. Tarsal a rangé un livre de plus à la bibliothèque.");
  }
  return true;
}
$("#btn-study").addEventListener("click", () => { recordPsyPointage({ confidence: selConfidence }); });
$("#btn-study-none").addEventListener("click", () => { recordPsyPointage({ aucun: true }); });

/* ═══════════════ POINTAGES DES AXES FUTURS (PRÉ-CÂBLAGE, 2026-12-02) ═══════════════
   Formats VALIDÉS par le joueur (voir work/precablage/pointages-axes-futurs.md).
   Toutes ces cartes sont INVISIBLES et inertes tant que la jauge de
   leur axe n'existe pas dans MJ.gauges (axisUnlocked — pilotage par
   les données, aucun verrou codé en dur) : renderFutureCards les
   montre, et chaque handler revérifie le déblocage avant d'agir.
   Électrik/Spectre/Normal : points PRÉ-CRÉDITÉS par l'appli selon
   les échelles fixes validées (le MJ corrige seulement un écart
   manifeste, jamais de ré-application). Sol : aucun point à
   l'entrée, jugement MJ à la clôture sur la somme des efforts.
   Feu : aucun panneau (voir l'écran de la cuisine). */
const PAS_TRANCHES = { moins10000: "Petite journée (< 10 000 pas)", "10000-15000": "Journée normale (10 000–15 000 pas)", "15000-20000": "Bonne marche (15 000–20 000 pas)", plus20000: "Grosse journée (20 000 pas et plus)" };
const SOMMEIL_TRANCHES = { moins6: "Nuit courte (< 6 h)", "6-7": "Nuit correcte (6–7 h)", "7-8": "Bonne nuit (7–8 h)", plus8: "Nuit de champion (> 8 h)" };
const SOL_EFFORTS = { "grand-rangement": "Grand rangement", "grand-tri": "Grand tri", "recurage": "Récurage en profondeur", "oublies": "Les oubliés", "reparation": "Réparation / bricolage", "reorganisation": "Réorganisation", "gros-dossier": "Gros dossier réglé", "enorme-chantier": "Énorme chantier" };
const ENERGIE_LABELS = ["", "Au plus bas", "Bas", "Moyen", "Bien", "Au top"];
function solEffortsToday() {
  const t = todayStr();
  if (!P.solEfforts || P.solEfforts.date !== t || !Array.isArray(P.solEfforts.list)) return { date: t, list: [] };
  return P.solEfforts;
}
function normalContactsToday() {
  const t = todayStr();
  if (!P.normalContacts || P.normalContacts.date !== t || typeof P.normalContacts.count !== "number") return { date: t, count: 0 };
  return P.normalContacts;
}
/* Visibilité + états des cartes des axes futurs. Appelée par
   renderSaisieLocks (donc à chaque rendu des saisies, des lieux et
   après chaque pointage) : un axe verrouillé = carte masquée, un
   axe débloqué = carte visible avec ses états du jour (efforts Sol
   déjà faits désactivés, plafond de contacts, énergie sélectionnée). */
function renderFutureCards() {
  if (!P || !MJ) return;
  const show = (sel, on) => { const el = $(sel); if (el) el.classList.toggle("hidden", !on); };
  show("#card-electrik", axisUnlocked("electrik"));
  show("#card-spectre", axisUnlocked("spectre"));
  show("#card-sol", axisUnlocked("sol"));
  show("#card-normal", axisUnlocked("normal"));
  const faits = solEffortsToday().list;
  $$("#sol-grid .sol-btn").forEach(b => {
    const fait = faits.includes(b.dataset.effort);
    b.disabled = fait; b.classList.toggle("done", fait);
  });
  const contacts = normalContactsToday();
  const bc = $("#btn-contact");
  if (bc) bc.disabled = contacts.count >= 2;
  const cn = $("#contact-note");
  if (cn && axisUnlocked("normal")) cn.innerHTML = contacts.count >= 2
    ? "Deux contacts aujourd'hui — c'est le maximum du jour, et le salon est fier de toi. La suite demain !"
    : `Un ami ou un membre de ta famille que tu n'avais pas contacté depuis un moment : <strong>+3 points</strong>, 2 fois par jour au maximum. <strong>${contacts.count}/2 aujourd'hui.</strong>`;
  const en = (P.energie && P.energie.date === todayStr()) ? P.energie.niveau : null;
  $$("#energie-row .chip").forEach(b => b.classList.toggle("selected", +b.dataset.energie === en));
}
/* ÉLECTRIK — « Marche du jour » : 1 toucher, 1×/jour, échelle de pas
   resserrée par le joueur le 2026-12-15 (0/2/3/4 : les premiers points
   à 10 000 pas). Le stamp est posé MÊME à 0 point : une petite journée
   déclarée vaut pointage et contact d'axe. Le stamp porte les points
   (pts) pour que l'écran de progression du jour courant les relise. */
$$("#pas-grid .futur-btn").forEach(b => b.addEventListener("click", () => {
  if (!axisUnlocked("electrik") || axisStamp("electrik")) return;
  const pts = +b.dataset.points;
  if (pts > 0) addGauge("electrik", pts, "Marche du jour");
  addPotins(2, null); P.dayLog.push({ date: todayStr(), label: `Marche du jour — ${PAS_TRANCHES[b.dataset.pas]}`, potins: 2 });
  logInput("marche", { pas: b.dataset.pas, points: pts, potins: 2 });
  stampAxis("electrik", "Marche du jour", { pts });
  save(); renderDayLog(); renderSaisieLocks();
  toast(pts > 0 ? `⚡ ${PAS_TRANCHES[b.dataset.pas]} — +${pts} point${pts > 1 ? "s" : ""} Électrik. Le moulin ronronne.` : `⚡ ${PAS_TRANCHES[b.dataset.pas]} — journée comptée, sans point Électrik. Le moulin attendra une plus grande balade.`);
}));
/* SPECTRE — « Nuit dernière » : 1 toucher le matin, échelle de durées
   validée (0/1/2/3). Le stamp est posé MÊME à 0 point : une nuit
   courte déclarée vaut pointage et contact d'axe. */
$$("#sleep-grid .futur-btn").forEach(b => b.addEventListener("click", () => {
  if (!axisUnlocked("spectre") || axisStamp("spectre")) return;
  const pts = +b.dataset.points;
  if (pts > 0) addGauge("spectre", pts, "Nuit dernière");
  addPotins(2, null); P.dayLog.push({ date: todayStr(), label: `Nuit dernière — ${SOMMEIL_TRANCHES[b.dataset.duree]}`, potins: 2 });
  logInput("sommeil", { duree: b.dataset.duree, points: pts, potins: 2 });
  stampAxis("spectre", "Nuit dernière", { pts });
  save(); renderDayLog(); renderSaisieLocks();
  toast(pts > 0
    ? `🌙 ${SOMMEIL_TRANCHES[b.dataset.duree]} — +${pts} point${pts > 1 ? "s" : ""} Spectre. La chambre te remercie.`
    : "🌙 Nuit courte pointée — 0 point Spectre, et c'est très bien de le dire. La chambre veillera plus fort ce soir.");
}));
/* Captures (compteur de pas) : elles valent réponse complète —
   l'appli ne fait que transmettre la photo, le MJ lit la valeur
   et pointe PAR PROCURATION (stamp + points dans l'état partagé,
   exactement comme les autres procurations). Aucun point ni
   stamp côté appli à l'envoi. (La capture « appli de sommeil » a
   été retirée de l'UI le 2026-12-06 — voir plus bas.) */
async function sendAxisCapture(file, kind, axis, okMsg) {
  if (!file || !axisUnlocked(axis)) return;
  let dataUrl;
  try { dataUrl = await resizeImageToDataUrl(file, 1200, 0.8); }
  catch (e) { toast("📷 Cette image n'a pas pu être lue — réessaie avec une autre capture."); return; }
  logInput(kind, { photoDataUrl: dataUrl, at: new Date().toISOString() });
  save();
  toast(okMsg);
}
$("#steps-photo").addEventListener("change", e => {
  if (e.target.files && e.target.files.length) sendAxisCapture(e.target.files[0], "marche_capture", "electrik", "⚡ Capture envoyée ! Okuba lit ton compteur de pas et pointe ta marche du jour.");
  e.target.value = "";
});
/* L'écouteur « capture de l'appli de sommeil » (#sleep-photo →
   input « sommeil_capture ») a été RETIRÉ le 2026-12-06 à la
   demande du joueur (pas d'appli de sommeil : le bouton de la
   carte « Nuit dernière » a disparu en même temps, voir
   index.html). sendAxisCapture subsiste pour la capture du
   compteur de pas (Électrik) ; le guetteur continue de traiter
   d'éventuels anciens inputs « sommeil_capture ». */
/* SOL — efforts EXCEPTIONNELS seulement : 1 toucher par effort,
   chacun 1×/jour, AUCUN point de jauge à l'entrée (jugement MJ à la
   clôture : somme des valeurs validées). Le minimum vital de la
   maison n'existe nulle part ici — par décision du joueur. */
$$("#sol-grid .sol-btn").forEach(b => b.addEventListener("click", () => {
  if (!axisUnlocked("sol")) return;
  const key = b.dataset.effort, pts = +b.dataset.points;
  const cur = solEffortsToday();
  if (cur.list.includes(key)) return;
  cur.list.push(key); P.solEfforts = cur;
  addPotins(1, null); P.dayLog.push({ date: todayStr(), label: `Effort maison — ${SOL_EFFORTS[key]}`, potins: 1 });
  logInput("effort_sol", { effort: key, points: pts, potins: 1 });
  save(); renderDayLog(); renderFutureCards();
  toast(`🔨 ${SOL_EFFORTS[key]} noté ! Les points Sol seront jugés ce soir, sur l'ensemble de la journée.`);
}));
/* NORMAL — contact retrouvé : 3 points, 2 par jour maximum. */
$("#btn-contact").addEventListener("click", () => {
  if (!axisUnlocked("normal")) return;
  const cur = normalContactsToday();
  if (cur.count >= 2) return;
  cur.count += 1; P.normalContacts = cur;
  addGauge("normal", 3, "Contact retrouvé");
  addPotins(1, null); P.dayLog.push({ date: todayStr(), label: "Contact retrouvé", potins: 1 });
  logInput("contact", { points: 3, potins: 1 });
  save(); renderDayLog(); renderFutureCards();
  toast("💌 Contact retrouvé — +3 points Normal. Le salon s'illumine un peu plus.");
});
/* NORMAL — traceur d'énergie : 5 niveaux, 0 point, modifiable dans
   la journée (le dernier toucher fait foi). Simple suivi. */
$$("#energie-row .chip").forEach(b => b.addEventListener("click", () => {
  if (!axisUnlocked("normal")) return;
  const niveau = +b.dataset.energie;
  P.energie = { date: todayStr(), niveau };
  logInput("energie", { niveau, label: ENERGIE_LABELS[niveau] });
  save(); renderFutureCards();
}));
function renderDayLog() {
  const items = P.dayLog.filter(l => l.date === todayStr());
  $("#day-log").innerHTML = items.length
    ? items.map(l => `<li><span>${l.label}</span>${l.potins ? `<span class="dl-potins">+${l.potins} ${icon("potins")}</span>` : ""}</li>`).join("")
    : `<li class="day-log-empty">Aucun pointage pour l'instant aujourd'hui — la pointeuse est patiente.</li>`;
}

/* ═══════════════ VILLAGE (canvas vertical défilant, balades) ═══════════════ */
// Carte : GRAND RECTANGLE VERTICAL 1:3 — grille 24×72 tuiles de 30 px
// (canvas 720×2160), découvert en scrollant la vue Village.
// CARTE v7 (2026-12-02, choix du joueur) : illustration générée par
// ChatGPT (préparation dans work/carte-v7/), déclinée en trois
// ambiances au layout IDENTIQUE (jour / crépuscule / nuit, voir
// « Ambiance selon l'heure » plus bas) — crépuscule et nuit sont
// des étalonnages du fond jour, géométrie identique au pixel près.
// Tout en haut, une grande PLACE pavée circulaire ; en son centre,
// LA POINTEUSE : le monument-machine en laiton de la scène
// d'ouverture (grand cadran, engrenages, manivelle), entouré de son
// anneau de fleurs. Ce n'est PAS un bâtiment : un obstacle qu'on
// contourne — et le lieu emblème du village, au bout nord de la
// grande avenue centrale. Les lieux s'étagent ensuite de part et
// d'autre de l'avenue et de ses quatre rues transversales : Maison
// Commune au nord-ouest (panneau d'affichage inclus dans sa zone),
// Bibliothèque au nord-est, Moulin à l'ouest, Bazar à l'est,
// Maison du joueur à l'ouest, Jardins au sud-ouest, Dojo à l'est,
// Source au sud-est. La parcelle aux guirlandes (centre-est, sous
// le Bazar) n'a AUCUNE zone cliquable : espace libre pour les
// fêtes et événements.
// Les bâtiments ci-dessous portent les pastilles de nom dessinées
// sur le décor et sont tous cliquables (voir CLICK_ZONES plus bas).
// UNITÉS : les rects BUILDINGS/POINTEUSE sont en TUILES (multipliés
// par TILE dans zoneRect et drawVillage). Les mesures v7 d'origine
// sont en % de la carte (work/carte-v7/carte-v7-mesures.json) ;
// conversion appliquée : x et w × 24/100 ; y et h × 72/100.
const TILE = 30, COLS = 24, ROWS = 72;
const BUILDINGS = [
  { id: "maisonCommune", nom: "Maison Commune", x: 0.72, y: 9.43, w: 9.19, h: 9.29, action: "missions" },
  { id: "dojo",          nom: "Dojo",           x: 14.83, y: 43.13, w: 8.28, h: 6.91, action: "saisie-combat" },
  { id: "bibliotheque",  nom: "Bibliothèque",   x: 14.93, y: 9.50, w: 7.99, h: 9.14, action: "saisie-psy" },
  { id: "moulin",        nom: "Chantier du moulin", x: 2.35, y: 19.66, w: 7.54, h: 10.30, action: "chantier" },
  { id: "boutique",      nom: "Le Bazar", x: 14.26, y: 23.40, w: 9.17, h: 6.84, action: "boutique" },
  { id: "jardins",       nom: "Jardins",        x: 0.48, y: 42.05, w: 10.39, h: 22.90, action: "saisie-plante" },
  { id: "maisonJoueur",  nom: "Maison du joueur (chantier)", x: 1.32, y: 31.03, w: 7.32, h: 7.56, action: "chantier" },
  { id: "source",        nom: "La Source",      x: 14.50, y: 52.56, w: 8.74, h: 16.56, action: "saisie-eau" }
];
const POINTEUSE = { x: 9.6, y: 2.66, w: 4.56, h: 5.9 }; // la machine en laiton ET son anneau de fleurs, au centre de la place (mesure v7 : 40,0 % / 3,7 % / 19,0 % / 8,2 %)

/* ── LE STAND BILAN DE L'INSTITUT (2026-12-05, décision du joueur) ──
   Le signal du bilan hebdomadaire : quand un bilan non regardé
   attend dans P.readyBilans, l'Institut plante son stand sur la
   place, À GAUCHE du monument de la Pointeuse — Romain et Élise
   attablés derrière leur table, pancarte « Bilan ». Toucher le
   stand lance la lecture du bilan (playBilan) ; dès que le bilan
   est regardé, le stand disparaît jusqu'au lundi suivant. Visuel
   unique détouré (assets/bilan/stand-bilan.webp), dessiné dans la
   passe de profondeur des marcheurs (tri par la ligne des pieds) :
   un Pokémon peut passer devant ou derrière le stand. Purement
   décoratif : aucun trajet bloqué, aucune zone de lieu modifiée,
   et l'ancienne carte d'accueil du bilan est SUPPRIMÉE (l'encadré
   « Focus de la semaine », lui, reste sur l'accueil).
   Position : centre et ligne des pieds en TUILES, largeur en px
   canvas (échelle des marcheurs : un habitant = 132 px). */
const BILAN_STAND = { cx: 6.1, feet: 7.6, w: 192 };
const bilanStandImg = new Image(); bilanStandImg.src = "assets/bilan/stand-bilan.webp";
/* Rectangle canvas (px) occupé par le stand, ou null tant que
   l'image n'est pas chargée ; hauteur déduite de son ratio réel. */
function bilanStandRect() {
  if (!bilanStandImg.complete || !bilanStandImg.naturalWidth) return null;
  const W = BILAN_STAND.w, H = W * bilanStandImg.naturalHeight / bilanStandImg.naturalWidth;
  const cxp = BILAN_STAND.cx * TILE + TILE / 2, fyp = BILAN_STAND.feet * TILE + TILE / 2;
  return { x0: cxp - W / 2, x1: cxp + W / 2, y0: fyp - H, y1: fyp, feetY: fyp };
}

/* ── Le réseau de routes (demande du joueur, 2026-12-01) ──
   Les habitants AU SOL se déplacent UNIQUEMENT le long des routes
   et allées dessinées sur la carte. CARTE v7 (2026-12-02) : une
   seule AVENUE CENTRALE (colonne 11,9) de la place au portail sud,
   QUATRE RUES TRANSVERSALES pleine largeur (rangées 21,0 / 31,6 /
   41,4 / 52,3) desservant chaque rangée de bâtiments, les portes
   presque toutes alignées sur les rues, la PLACE en double anneau
   pavé autour du parterre fleuri de la Pointeuse (contourné,
   jamais traversé), les allées des parcelles des Jardins et le
   petit réseau de la Source (rive ouest + ponton de l'étang, aucun
   nœud dans l'eau). La parcelle aux guirlandes n'a aucun nœud : on
   la contourne par les rues 31,6 et 41,4.
   Graphe de nœuds [colonne, rangée] + arêtes ; trajet par Dijkstra
   (poids = distance). Source mesurée : work/carte-v7/
   carte-v7-graphe.json (contrôle de préparation : 51 nœuds,
   57 arêtes, connexité 51/51, portes 8/8).
   EXCEPTION : les Pokémon de type Vol volent en ligne droite,
   au-dessus des toits (voir residentIsFlying et drawVillage). */
const RN = {
  entreeN: [11.9, 0.5],
  // la place de la Pointeuse (double anneau pavé autour du parterre fleuri)
  plN: [11.9, 1.6], plNO: [9.0, 2.9], plNE: [14.9, 2.9], plO: [7.7, 5.8], plE: [16.3, 5.8],
  plSO: [9.0, 8.7], plSE: [14.9, 8.7], plS: [11.9, 10.0], plPorte: [13.6, 10.2],
  plO2: [5.6, 5.8], plE2: [18.3, 5.8], plSO2: [8.4, 9.9], plSE2: [15.5, 9.9], plSortie: [11.9, 14.4],
  // rue transversale 1 (rangée 21,0) : mairie et bibliothèque
  rueO21: [1.5, 21.0], mair21: [5.8, 21.0], rueC21: [11.9, 21.0], bib21: [19.0, 21.0], rueE21: [22.5, 21.0],
  porteMairie: [5.8, 19.6], porteBiblio: [19.0, 19.6],
  // rue transversale 2 (rangée 31,6) : moulin et Bazar
  rueO31: [1.5, 31.6], mou31: [8.6, 31.6], rueC31: [11.9, 31.6], bou31: [19.0, 31.6], rueE31: [22.5, 31.6],
  porteMoulin: [8.6, 30.3], porteBoutique: [19.0, 31.0],
  // rue transversale 3 (rangée 41,4) : maison du joueur
  rueO41: [1.5, 41.4], mai41: [4.4, 41.4], rueC41: [11.9, 41.4], rueE41: [22.5, 41.4],
  porteMaison: [4.4, 39.1],
  // rue transversale 4 (rangée 52,3) : Jardins et Dojo
  rueO52: [1.5, 52.3], jar52: [6.2, 52.3], rueC52: [11.9, 52.3], src52: [14.2, 52.3], doj52: [19.0, 52.3], rueE52: [22.5, 52.3],
  porteJardins: [6.2, 51.0], porteDojo: [19.0, 51.0],
  // allées des Jardins, avenue sud et réseau de la Source
  jardinsN: [6.0, 59.4], jardinsS: [6.2, 67.5], aveC62: [11.9, 62.0], portail: [11.9, 70.6],
  srcN: [14.2, 56.5], srcO: [14.2, 61.8], porteSource: [18.5, 61.8], etangN: [19.0, 63.2], etangO: [14.4, 64.8]
};
const ROAD_NODES = Object.values(RN);
const NI = {}; Object.keys(RN).forEach((k, i) => NI[k] = i);
const ROAD_EDGES = [
  ["entreeN","plN"],["plN","plNO"],["plN","plNE"],["plNO","plO"],["plNE","plE"],["plO","plSO"],["plE","plSE"],
  ["plSO","plS"],["plSE","plS"],["plS","plPorte"],["plPorte","plSE"],["plO","plO2"],["plE","plE2"],
  ["plO2","plSO2"],["plE2","plSE2"],["plSO","plSO2"],["plSE","plSE2"],["plSO2","plSortie"],["plSE2","plSortie"],["plS","plSortie"],
  ["plSortie","rueC21"],["rueC21","rueC31"],["rueC31","rueC41"],["rueC41","rueC52"],["rueC52","aveC62"],["aveC62","portail"],
  ["rueO21","mair21"],["mair21","rueC21"],["rueC21","bib21"],["bib21","rueE21"],["porteMairie","mair21"],["porteBiblio","bib21"],
  ["rueO31","mou31"],["mou31","rueC31"],["rueC31","bou31"],["bou31","rueE31"],["porteMoulin","mou31"],["porteBoutique","bou31"],
  ["rueO41","mai41"],["mai41","rueC41"],["rueC41","rueE41"],["porteMaison","mai41"],
  ["rueO52","jar52"],["jar52","rueC52"],["rueC52","src52"],["src52","doj52"],["doj52","rueE52"],["porteJardins","jar52"],["porteDojo","doj52"],
  ["jar52","jardinsN"],["jardinsN","jardinsS"],
  ["src52","srcN"],["srcN","srcO"],["srcO","porteSource"],["porteSource","etangN"],["srcO","etangO"],["etangO","etangN"]
].map(([a, b]) => [NI[a], NI[b]]);
const ROAD_ADJ = ROAD_NODES.map(() => []);
ROAD_EDGES.forEach(([a, b]) => {
  const d = Math.hypot(ROAD_NODES[a][0] - ROAD_NODES[b][0], ROAD_NODES[a][1] - ROAD_NODES[b][1]);
  ROAD_ADJ[a].push([b, d]); ROAD_ADJ[b].push([a, d]);
});
/* Sous-graphe de la place : Okuba n'en sort jamais (voir stepOkuba). */
const PLAZA_KEYS = Object.keys(RN).filter(k => k.startsWith("pl"));
const PLAZA_SET = new Set(PLAZA_KEYS.map(k => NI[k]));
const PLAZA_ADJ = ROAD_NODES.map((_, i) => PLAZA_SET.has(i) ? ROAD_ADJ[i].filter(([j]) => PLAZA_SET.has(j)) : []);
/* Trajet le plus court entre deux nœuds (Dijkstra). Renvoie la
   liste des indices de nœuds, départ et destination inclus, ou
   null si le graphe (ou le sous-graphe) ne relie pas les deux. */
function findRoadPath(a, b, adj) {
  adj = adj || ROAD_ADJ;
  if (a === b) return [a];
  const dist = new Map([[a, 0]]), prev = new Map(), done = new Set();
  for (;;) {
    let u = -1, du = Infinity;
    for (const [k, v] of dist) if (!done.has(k) && v < du) { du = v; u = k; }
    if (u === -1) return null;
    if (u === b) break;
    done.add(u);
    for (const [v, w] of adj[u]) {
      const nd = du + w;
      if (nd < (dist.has(v) ? dist.get(v) : Infinity)) { dist.set(v, nd); prev.set(v, u); }
    }
  }
  const path = [b];
  let cur = b;
  while (cur !== a) { cur = prev.get(cur); if (cur === undefined) return null; path.unshift(cur); }
  return path;
}
function nearestRoadNode(x, y, set) {
  let best = -1, bd = Infinity;
  ROAD_NODES.forEach((n, i) => {
    if (set && !set.has(i)) return;
    const d = Math.hypot(n[0] - x, n[1] - y);
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}
/* Destinations des balades : portes des lieux, place, étang,
   portail, carrefours — toujours DES NŒUDS du réseau. */
const WAYPOINT_KEYS = ["plPorte", "plS", "plO", "plE", "plNO", "plNE", "plO2", "plE2", "porteMairie", "porteBiblio", "porteMoulin", "porteBoutique", "porteMaison", "porteJardins", "porteDojo", "porteSource", "jardinsN", "jardinsS", "etangO", "etangN", "portail", "rueC21", "rueC31", "rueC41", "rueC52"];
/* Type Vol : les données d'espèce de l'appli ne portent pas les
   types des Pokémon — la détection lit donc (1) un champ `types`
   éventuellement publié par le MJ dans la fiche du résident, et
   (2) à défaut, la table des n° de Pokédex des espèces de type Vol
   du périmètre du village (Gén. 1–4). Type inconnu = au sol. */
const FLYING_DEX = new Set([6, 12, 16, 17, 18, 21, 22, 41, 42, 83, 84, 85, 123, 130, 142, 144, 145, 146, 149, 163, 164, 165, 166, 169, 176, 187, 188, 189, 193, 198, 207, 225, 227, 249, 250, 267, 276, 277, 279, 284, 291, 333, 334, 357, 373, 384, 396, 397, 398, 414, 415, 426, 430, 441, 468, 469, 472]);
function residentIsFlying(r) {
  if (!r) return false;
  if (Array.isArray(r.types) && r.types.some(t => /vol/i.test(String(t)))) return true;
  return FLYING_DEX.has(r.dex);
}
/* ── Okuba en balade BORNÉE sur la place de la Pointeuse ──
   PNJ décoratif demandé par le joueur (2026-12-01) : le gardien se
   promène, mais UNIQUEMENT sur la PLACE pavée qui entoure le
   monument de la Pointeuse (carte v7 : la place circulaire est tout
   en haut du village). Comme les habitants, il suit les allées du
   réseau — trajets calculés sur le SOUS-GRAPHE de la place
   (PLAZA_ADJ) : il contourne le monument et son parterre fleuri,
   et ne quitte jamais la place. Son sprite (assets/
   okuba-walker.png, produit par work/gen-walkers-256.py depuis le
   grand détouré) est un corps entier en 256×256 px : le village le
   dessine à 132 px, donc en RÉDUCTION — net. (Les anciens fichiers
   64×64, montés en upscale ×2, le rendaient tout flou : correction
   du joueur, 2026-12-01. Les marcheurs des costumes rares sont en
   256×256 aussi.) Il reçoit le même traitement d'affichage que les
   Pokémon (même taille à l'écran, même bobbing, même étiquette).
   Ce n'est PAS un résident : pas de fiche, pas d'assignation aux
   missions, pas de jauge. */
const OKUBA_WALKER_SPRITE = "assets/okuba-walker.png";
const OKUBA_ZONE = { x0: 4.0, y0: 1.0, x1: 20.0, y1: 15.2 }; // tuiles : la place pavée entière (carte v7), bornes de sa balade
const OKUBA_DOOR = { x: 13.6, y: 10.2 }; // au pied SUD-EST du monument de la Pointeuse (nœud plPorte) : son poste, pauses longues — même convention qu'en v6 : décalé pour ne pas masquer l'étiquette « Pointeuse » du lieu
const OKUBA_HOME = NI.plPorte;
const OKUBA_SPOTS = ["plN", "plNO", "plNE", "plO", "plE", "plSO", "plSE", "plS", "plPorte", "plO2", "plE2", "plSO2", "plSE2", "plSortie"];
let okubaWalker = null;
function initOkuba() {
  if (okubaWalker) return; // créé une fois : il ne se téléporte pas quand le village se re-rend
  const img = new Image(); img.src = okubaWalkerSprite(); // costume du jour (classique le plus souvent)
  okubaWalker = { name: "Okuba", x: OKUBA_DOOR.x, y: OKUBA_DOOR.y, tx: OKUBA_DOOR.x, ty: OKUBA_DOOR.y, node: OKUBA_HOME, destNode: OKUBA_HOME, path: [], wait: 200, img };
}
/* Moteur de suivi de trajet, partagé par Okuba et les habitants au
   sol : avance le long de w.path (indices de nœuds du réseau) à la
   vitesse donnée ; renvoie true quand la destination est atteinte.
   w.tx / w.ty suivent le prochain point de passage (compat). */
function stepAlongPath(w, speed) {
  while (w.path && w.path.length) {
    const t = ROAD_NODES[w.path[0]];
    w.tx = t[0]; w.ty = t[1];
    const dx = t[0] - w.x, dy = t[1] - w.y, d = Math.hypot(dx, dy);
    if (d < .06) { w.node = w.path.shift(); continue; }
    const s = Math.min(speed, d);
    w.x += dx / d * s; w.y += dy / d * s;
    return false;
  }
  return true;
}
function stepOkuba() {
  const w = okubaWalker; if (!w) return;
  if (w.wait > 0) { w.wait--; return; }
  if (!w.path || !w.path.length) {
    // destination suivante : toujours un nœud DE LA PLACE ; une
    // fois sur trois environ, retour devant la Pointeuse pour une
    // longue pause — c'est son poste, il y revient sans cesse.
    let dest = OKUBA_HOME;
    if (Math.random() >= .34) {
      dest = NI[OKUBA_SPOTS[Math.floor(Math.random() * OKUBA_SPOTS.length)]];
      if (dest === w.node) dest = OKUBA_HOME;
    }
    const from = (typeof w.node === "number") ? w.node : nearestRoadNode(w.x, w.y, PLAZA_SET);
    const path = findRoadPath(from, dest, PLAZA_ADJ);
    if (!path) { w.wait = 120; return; }
    w.destNode = dest;
    w.path = path.slice(1);
    if (!w.path.length) w.wait = dest === OKUBA_HOME ? 400 + Math.random() * 500 : 140 + Math.random() * 320;
    return;
  }
  if (stepAlongPath(w, .032)) {
    w.node = w.destNode;
    w.wait = w.destNode === OKUBA_HOME ? 400 + Math.random() * 500 : 140 + Math.random() * 320;
  }
}
/* ── Les costumes d'Okuba : classique 4/5, rare 1/5 (demande du
   joueur, 2026-12-01) ──
   Chaque journée de jeu (frontière 04:00, todayStr()), Okuba porte
   le plus souvent son costume classique — mais certains jours, il
   apparaît dans l'un de ses 8 costumes rares, gardé TOUTE la
   journée : le sprite de balade du village change, la pose
   « normale » de l'écran de chargement aussi, et ses phrases au
   toucher deviennent celles du costume (10 textes écrits par le MJ
   dans l'état partagé, clé `costumeLines` ; 5 tirés pour la
   journée).
   TIRAGE DÉTERMINISTE : le résultat ne dépend que de la date de jeu
   (graine = hash FNV-1a de la date) — aucun jeton serveur, aucun
   écrit nécessaire pour décider : tous les chargements du jour
   donnent le même costume, sur tous les appareils. Probabilité
   d'un jour rare : 1/5 (graine % 5 === 0) ; costume = (graine >> 3)
   % 8 ; sélection des 5 phrases : Fisher-Yates ensemencé par
   (date + costume), 5 indices distincts parmi les 10.
   Le résultat du jour est aussi inscrit dans l'état partagé
   (P.okubaCostume = {date, costume}) lors de la synchro habituelle
   — simple traçabilité pour le MJ, l'appli ne le relit jamais pour
   décider.
   FORÇAGES DE TEST (paramètre d'URL) : ?costume=<id> force un
   costume, ?costume=classique force le classique, ?costume=auto
   (ou paramètre absent) revient au tirage du jour. */
const COSTUME_IDS = ["chill", "vacances", "workout", "pyjama", "ceremonie", "terraiste", "etouraptor", "komala"];
const COSTUME_WALKERS = {
  chill: "assets/okuba-walker-chill.png", vacances: "assets/okuba-walker-vacances.png",
  workout: "assets/okuba-walker-workout.png", pyjama: "assets/okuba-walker-pyjama.png",
  ceremonie: "assets/okuba-walker-ceremonie.png", terraiste: "assets/okuba-walker-terraiste.png",
  etouraptor: "assets/okuba-walker-etouraptor.png", komala: "assets/okuba-walker-komala.png"
};
const COSTUME_LOADING = {
  chill: "assets/okuba-costume-chill.png", vacances: "assets/okuba-costume-vacances.png",
  workout: "assets/okuba-costume-workout.png", pyjama: "assets/okuba-costume-pyjama.png",
  ceremonie: "assets/okuba-costume-ceremonie.png", terraiste: "assets/okuba-costume-terraiste.png",
  etouraptor: "assets/okuba-costume-etouraptor.png", komala: "assets/okuba-costume-komala.png"
};
function costumeHash(str) {
  let h = 2166136261; // FNV-1a 32 bits
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function costumeRollForDate(dateStr) {
  const h = costumeHash("bourg-pointage:" + dateStr);
  if (h % 5 !== 0) return null; // 4/5 : costume classique
  return COSTUME_IDS[(h >>> 3) % COSTUME_IDS.length];
}
function costumeLineIndexes(dateStr, costumeId, count) {
  let s = costumeHash("phrases:" + dateStr + ":" + costumeId);
  const idx = Array.from({ length: count }, (_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0; // LCG : la graine avance à chaque pas
    const j = s % (i + 1);
    const t = idx[i]; idx[i] = idx[j]; idx[j] = t;
  }
  return idx.slice(0, Math.min(5, count));
}
let okubaCostumeForced; // undefined = tirage auto ; null = classique forcé ; sinon id de costume forcé
try {
  const c = new URLSearchParams(location.search).get("costume");
  if (c === "classique") okubaCostumeForced = null;
  else if (c && c !== "auto" && COSTUME_IDS.includes(c)) okubaCostumeForced = c;
} catch (e) {}
function okubaCostumeToday() {
  if (okubaCostumeForced !== undefined) return okubaCostumeForced;
  return costumeRollForDate(todayStr());
}
function okubaWalkerSprite() {
  const c = okubaCostumeToday();
  return c ? COSTUME_WALKERS[c] : OKUBA_WALKER_SPRITE;
}
/* Si la journée a basculé pendant que l'appli était ouverte (retour
   au premier plan), le sprite de balade suit le costume du jour. */
function refreshOkubaCostume() {
  if (!okubaWalker) return;
  const src = okubaWalkerSprite();
  if (!okubaWalker.img.src.endsWith(src)) okubaWalker.img.src = src;
}

/* ── Les phrases d'Okuba (demande du joueur, 2026-12-01) ──
   Toucher Okuba dans le village ouvre une petite bulle (pas le
   lecteur VN) affichant UNE de ses phrases. Les textes 'jour'
   (écrits côté MJ) sont lus, par priorité : (a) la table Supabase
   `okuba_lines` (id, text, kind) ; (b) à défaut,
   player_state.data.classicLines (état partagé) ; (c) à défaut,
   les phrases de secours codées en dur — voir ensureOkubaLines.
   Aucune erreur visible dans tous les cas. Les données peuvent
   encore contenir des lignes 'cloture' : elles sont chargées
   (compatibilité) mais JAMAIS servies — les phrases de clôture
   sont ABOLIES (correction du joueur, 2026-12-01).
   TIRAGE DU JOUR : à chaque journée de jeu (frontière 04:00,
   todayStr()), 13 textes 'jour' DISTINCTS sont tirés au sort —
   vrai aléatoire (Fisher-Yates), jamais déterministe par date.
   Chaque clic sert un texte au hasard parmi ceux du jour pas
   encore dits : aucune répétition tant que la sélection n'est pas
   épuisée. Les 13 épuisés, le service TOURNE EN BOUCLE ALÉATOIRE
   sur la sélection du jour : nouveau tirage au hasard à chaque
   clic, indéfiniment, en évitant la phrase servie juste avant
   quand la sélection en compte plus d'une. L'état du jour (date
   de jeu, ids tirés, ids dits, dernier id servi) est persisté en
   localStorage (clé dédiée : état purement local et cosmétique,
   il ne transite ni par player_state ni par le MJ). */
const OKUBA_FALLBACK_LINES = [
  { id: "secours-1", kind: "jour", text: "La pointeuse est en ordre. C'est déjà ça." },
  { id: "secours-2", kind: "jour", text: "Un jour ordinaire, pointé à l'heure. Parfait." },
  { id: "secours-3", kind: "jour", text: "Je garde la pointeuse. Le village garde le reste." }
];
let okubaLines = null; // null = pas encore chargées ; sinon [{id, text, kind}]
let okubaLinesSource = null; // 'table' | 'classic' | 'secours'
let okubaCostumeLines = null; // phrases de costume lues depuis la table okuba_lines (kind "costume:<id>") : {costumeId: [textes]} ; null = pas chargées
/* Source des phrases d'un costume : la table d'abord (branchement
   Supabase du 2026-12-03, mot « relance » du joueur), l'état partagé
   (P.costumeLines) en repli tant que la table ne les porte pas. */
function costumeLinesOf(cid) {
  if (okubaCostumeLines && Array.isArray(okubaCostumeLines[cid]) && okubaCostumeLines[cid].length) return okubaCostumeLines[cid];
  const cl = (typeof P !== "undefined" && P && P.costumeLines) ? P.costumeLines[cid] : null;
  return (Array.isArray(cl) && cl.length) ? cl : null;
}
/* Priorité des sources pour les phrases CLASSIQUES (2026-12-01) :
   (a) la table Supabase `okuba_lines` si elle renvoie des lignes ;
   (b) sinon player_state.data.classicLines (état partagé adopté au
   boot, écrit par le MJ : {jour:[{id,text}], cloture:[{id,text}]}) —
   c'est la source effective tant que la table n'existe pas ;
   (c) sinon les phrases de secours codées en dur.
   Tant que la source reste 'secours', chaque appel retente la montée
   vers (a)/(b) : un appel trop tôt (état partagé pas encore adopté)
   ne fige donc pas les phrases de secours pour la session. */
async function ensureOkubaLines() {
  if (okubaLinesSource === "table" || okubaLinesSource === "classic") return;
  if (!okubaLines) { okubaLines = OKUBA_FALLBACK_LINES; okubaLinesSource = "secours"; }
  if (!SB_ON) return;
  try {
    const res = await sbFetch("okuba_lines?select=id,text,kind&order=id.asc");
    const rows = await res.json();
    const all = (Array.isArray(rows) ? rows : []).filter(r => r && r.text && typeof r.kind === "string");
    const clean = all.filter(r => r.kind === "jour" || r.kind === "cloture");
    const costumes = {};
    for (const r of all) {
      const m = /^costume:([a-z]+)$/.exec(r.kind);
      if (m) { (costumes[m[1]] = costumes[m[1]] || []).push(r.text); }
    }
    if (Object.keys(costumes).length) okubaCostumeLines = costumes;
    if (clean.length) { okubaLines = clean; okubaLinesSource = "table"; return; }
  } catch (e) { /* table absente ou base injoignable : on tente la source (b), en silence */ }
  const cl = (typeof P !== "undefined" && P) ? P.classicLines : null;
  if (cl && Array.isArray(cl.jour) && cl.jour.length) {
    const fromClassic = [
      ...cl.jour.filter(l => l && l.text).map(l => ({ id: String(l.id), text: l.text, kind: "jour" })),
      ...(Array.isArray(cl.cloture) ? cl.cloture : []).filter(l => l && l.text).map(l => ({ id: String(l.id), text: l.text, kind: "cloture" }))
    ];
    if (fromClassic.length) { okubaLines = fromClassic; okubaLinesSource = "classic"; }
  }
}
const OKUBA_DAY_KEY = "bourgPointage.okubaDay.v1";
let okubaDay = null; // { date, costume (id ou null), drawn:[ids], said:[ids], last } — last = dernier id servi (anti-répétition immédiate en boucle) ; les anciens états persistés (champ clotureIdx) restent lisibles, le champ est simplement ignoré
function saveOkubaDay() { try { localStorage.setItem(OKUBA_DAY_KEY, JSON.stringify(okubaDay)); } catch (e) {} }
/* Résolution d'un id de phrase du jour : les ids « costume-<id>-<n> »
   pointent dans P.costumeLines (état partagé, écrit par le MJ) ; les
   autres, dans la table okuba_lines (ou les phrases de secours). */
function okubaLineText(id) {
  const m = /^costume-([a-z]+)-(\d+)$/.exec(id);
  if (m) {
    const arr = costumeLinesOf(m[1]);
    return (Array.isArray(arr) && arr[+m[2]]) ? arr[+m[2]] : null;
  }
  const l = (okubaLines || []).find(x => String(x.id) === String(id));
  return l ? l.text : null;
}
async function ensureOkubaDay() {
  await ensureOkubaLines();
  const today = todayStr();
  /* Jour de costume rare : si les phrases du costume sont présentes
     dans l'état partagé, le pool du jour = les 5 phrases du costume
     choisies par la graine (voir « Costumes d'Okuba »). Sinon — clé
     absente, base injoignable — repli silencieux sur les phrases
     classiques : jamais d'erreur visible. */
  const costume = okubaCostumeToday();
  const cl = costume ? costumeLinesOf(costume) : null;
  const mode = (costume && Array.isArray(cl) && cl.length) ? costume : null;
  /* Garde anti-tirage empoisonné (bug constaté le 2026-12-04) : un
     tirage du jour fait depuis une source transitoire (phrases de
     secours, ids « secours-* ») devient illisible quand la source
     réelle (table) prend le relais — plus aucune phrase ne se
     résout et le clic retombe sur le toast de secours jusqu'à
     04:00. Un tirage n'est donc restauré que si au moins un de ses
     ids se résout encore en texte ; sinon, on retire le jour. */
  const dayUsable = (d) => d && d.date === today && (d.costume || null) === mode && Array.isArray(d.drawn) && Array.isArray(d.said) && d.drawn.some(id => okubaLineText(id) != null);
  if (dayUsable(okubaDay)) return;
  try {
    const saved = JSON.parse(localStorage.getItem(OKUBA_DAY_KEY) || "null");
    if (dayUsable(saved)) { okubaDay = saved; return; }
  } catch (e) {}
  if (mode) {
    const idxs = costumeLineIndexes(today, mode, cl.length);
    okubaDay = { date: today, costume: mode, drawn: idxs.map(i => "costume-" + mode + "-" + i), said: [], last: null };
  } else {
    const pool = okubaLines.filter(l => l.kind === "jour");
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
    okubaDay = { date: today, costume: null, drawn: pool.slice(0, Math.min(13, pool.length)).map(l => l.id), said: [], last: null };
  }
  saveOkubaDay();
}
function nextOkubaLine() {
  if (!okubaDay || !okubaLines) return null;
  const restantes = okubaDay.drawn.filter(id => !okubaDay.said.includes(id) && okubaLineText(id) != null);
  if (restantes.length) {
    const id = restantes[Math.floor(Math.random() * restantes.length)];
    okubaDay.said.push(id); okubaDay.last = id; saveOkubaDay();
    return okubaLineText(id);
  }
  /* Sélection du jour épuisée : BOUCLE ALÉATOIRE indéfinie sur la
     sélection du jour (correction du joueur, 2026-12-01 : les
     phrases de clôture sont abolies, plus jamais servies — même si
     les données en contiennent encore). Nouveau tirage au hasard à
     chaque clic, en évitant la phrase servie juste avant quand la
     sélection en compte plus d'une. Les phrases servies en boucle
     ne s'ajoutent PAS à `said` : `said` reste le compte des phrases
     du jour dites une première fois. Vaut pour les jours classiques
     (13 phrases) comme pour les jours en costume (5 phrases). */
  const pool = okubaDay.drawn.filter(id => okubaLineText(id) != null);
  if (!pool.length) return null;
  const candidates = pool.length > 1 ? pool.filter(id => id !== okubaDay.last) : pool;
  const id = candidates[Math.floor(Math.random() * candidates.length)];
  okubaDay.last = id; saveOkubaDay();
  return okubaLineText(id);
}
/* Hit-test d'Okuba (même boîte que les Pokémon en balade). Les
   Pokémon restent PRIORITAIRES : le clic teste walkerAt() d'abord,
   okubaAt() ensuite, les zones de bâtiments en dernier. */
function okubaAt(cx, cy) {
  if (!okubaWalker) return false;
  const { px, py } = canvasPoint(cx, cy);
  // Boîte RESSERRÉE sur le corps du sprite (plus étroite que celle
  // des Pokémon) : Okuba rôde devant la Pointeuse, et le bâtiment
  // derrière lui doit rester largement cliquable.
  const cxp = okubaWalker.x * TILE + TILE / 2, cyp = okubaWalker.y * TILE + TILE / 2;
  return px >= cxp - 36 && px <= cxp + 36 && py >= cyp - 116 && py <= cyp + 18;
}
/* Placement sûr des bulles du village (correctif du 2026-12-04,
   bug signalé par le joueur : la bulle d'Okuba COUPÉE en haut la
   plupart du temps). Cause : la bulle est ancrée au-dessus du sprite
   (translate(-50%,-100%)) dans un cadre en overflow:hidden — quand
   le marcheur est haut dans le village, le haut de la bulle sort du
   cadre et se fait rogner. Correctif À LA RACINE, partagé par les
   deux bulles du village (Okuba + relations) : une fois la bulle
   positionnée au-dessus, on la MESURE ; si elle déborde en haut,
   elle BASCULE sous le sprite (classe .bubble-below, flèche en
   haut) ; si elle déborde encore en bas, on la remonte juste assez ;
   horizontalement, on la recentre dans le cadre. La bulle reste
   donc TOUJOURS entière et lisible. (L'animation fadein est coupée
   au passage : ses keyframes écrasaient le transform de centrage
   pendant la mesure.) */
function fitVillageBubble(b, belowTopPct) {
  if (!b || !b.parentElement) return;
  const frame = b.parentElement;
  b.style.animation = "none";
  b.classList.remove("bubble-below");
  b.style.marginLeft = "0px";
  const fr = frame.getBoundingClientRect();
  let br = b.getBoundingClientRect();
  // La plaque de nom dépasse d'environ 13 px au-dessus de la bulle :
  // on exige 18 px de marge dans le cadre avant de rester au-dessus.
  if (br.top < fr.top + 18) {
    b.classList.add("bubble-below");
    b.style.top = belowTopPct + "%";
    br = b.getBoundingClientRect();
    if (br.bottom > fr.bottom - 6) {
      b.style.top = `calc(${belowTopPct}% - ${Math.ceil(br.bottom - (fr.bottom - 6))}px)`;
      br = b.getBoundingClientRect();
    }
  }
  if (br.left < fr.left + 6) b.style.marginLeft = Math.ceil(fr.left + 6 - br.left) + "px";
  else if (br.right > fr.right - 6) b.style.marginLeft = "-" + Math.ceil(br.right - (fr.right - 6)) + "px";
}
let okubaBubbleTimer = null;
async function showOkubaBubble() {
  await ensureOkubaDay();
  const text = nextOkubaLine();
  const b = $("#okuba-bubble");
  if (!b || !okubaWalker) return;
  if (!text) { toast("Okuba hoche la tête, l'air fatigué."); return; }
  $("#okuba-bubble-text").textContent = text;
  b.style.left = ((okubaWalker.x * TILE + TILE / 2) / (COLS * TILE) * 100) + "%";
  b.style.top = ((okubaWalker.y * TILE - 112) / (ROWS * TILE) * 100) + "%";
  b.classList.remove("hidden");
  fitVillageBubble(b, ((okubaWalker.y * TILE + TILE / 2 + 26) / (ROWS * TILE) * 100));
  clearTimeout(okubaBubbleTimer);
  okubaBubbleTimer = setTimeout(() => b.classList.add("hidden"), 5200);
}
/* ── Bulles de relations (fonctionnalité validée par le joueur,
   2026-12-02) ───────────────────────────────────────────────────
   Toucher un Pokémon RÉSIDENT du village (pas Okuba, qui garde ses
   phrases et son quiz) fait apparaître, AVANT sa fiche, une bulle
   façon BD au-dessus de lui pendant 3 secondes : un commentaire sur
   un AUTRE résident — sa « cible du jour ». La bulle se ferme toute
   seule, puis la fiche de stats s'ouvre (comportement historique du
   clic). Historique : pendant la séquence, les autres clics étaient
   ignorés — SUPPRIMÉ le 2026-12-26 (demande du joueur) : un clic sur
   un autre marcheur remplace la bulle en cours (voir onWalkerClick).
   CIBLE DU JOUR : unique par journée de jeu et par Pokémon,
   déterministe (hash FNV-1a — le même que les costumes d'Okuba —
   de « relations:<date de jeu>:<id du cliqué> »), choisie parmi les
   autres résidents actuels du village (fiche au statut « resident »,
   y compris ceux partis en mission : on peut parler d'un absent).
   Elle change au changement de journée de jeu.
   PHRASE : UNE ligne par journée de jeu et par Pokémon (règle du
   joueur, 2026-12-03) : le choix parmi les 4 phrases du niveau
   d'entente SECRET de la paire (cliqué ↔ cible), lu dans
   game_state.data.relations (clé = ids triés joints par « | »,
   valeur 1–8), est DÉTERMINISTE — hash FNV-1a de « relations-phrase:
   <date de jeu>:<id du cliqué>:<id de la cible>:<niveau> » — donc
   STABLE à tous les clics de la journée tant que le niveau de la
   paire ne bouge pas. SEULE exception, voulue par le joueur : si la
   relation de la paire ÉVOLUE en cours de journée (aparté, colis
   Relations, fête, évolution…), le niveau relu change, le hash
   change avec lui, et la bulle affiche la NOUVELLE phrase, issue de
   la table du NOUVEAU niveau, toujours sur la même cible du jour.
   AUCUN nombre n'est jamais affiché : la bulle ne
   révèle l'entente que qualitativement, par le ton de la phrase —
   c'est voulu et validé par le joueur. Replis : matrice absente ou
   paire introuvable → niveau 5 ; village à un seul résident (ou
   cible introuvable) → pas de bulle, la fiche s'ouvre directement.
   Les 32 phrases ci-dessous sont le texte EXACT validé par le
   joueur (work/relations/phrases-bulles-validees.md) — « XXX » est
   remplacé par le nom affiché de la cible. Ne pas retoucher. */
const RELATION_PHRASES = {
  1: [
    "Il me tarde que XXX quitte le village.",
    "Si XXX pouvait déménager très loin, genre… un autre village ?",
    "Je change de route quand je croise XXX. Toujours.",
    "XXX ? Connais pas. Et je tiens à ce que ça reste comme ça."
  ],
  2: [
    "Entre XXX et moi, c'est simple : on ne se parle pas.",
    "XXX m'a encore regardé de travers. Enfin, je crois. Ça suffit.",
    "Je préfère travailler seul. Surtout quand XXX est dans le coin.",
    "Un jour sans croiser XXX est un bon jour."
  ],
  3: [
    "XXX ? On se dit bonjour. De loin. Parfois.",
    "Je n'ai rien contre XXX. Rien pour, non plus.",
    "XXX fait sa vie, je fais la mienne. Ça nous va très bien.",
    "Si XXX me demande un service, je regarderai mon emploi du temps. Longtemps."
  ],
  4: [
    "XXX me laisse indifférent.",
    "XXX ? Ah oui, il habite ici, lui aussi.",
    "Ni chaud ni froid, XXX. Juste… là.",
    "Je pourrais décrire XXX en un mot : présent."
  ],
  5: [
    "XXX est correct. On s'entend normalement, quoi.",
    "Travailler avec XXX, ça se fait sans souci.",
    "XXX n'est pas désagréable. C'est déjà ça.",
    "On se croise, on se salue, tout va bien avec XXX."
  ],
  6: [
    "XXX est sympa, je suis toujours content de le croiser.",
    "Avec XXX, le travail passe plus vite.",
    "J'aime bien XXX. Il a quelque chose, ce Pokémon.",
    "Si je dois choisir une équipe, XXX ne me dérangerait pas du tout."
  ],
  7: [
    "XXX, c'est un vrai copain. Le village serait moins drôle sans lui.",
    "Je peux compter sur XXX, et ça, ça n'a pas de prix.",
    "Les journées sont meilleures quand XXX est dans le coin.",
    "XXX et moi, on se comprend sans se parler."
  ],
  8: [
    "J'adore XXX !",
    "XXX, c'est mon Pokémon préféré du village. Ne le répète pas aux autres.",
    "Si XXX partait, je partirais le chercher. Aussi simple que ça.",
    "Tout est plus beau quand XXX est là. Même les lundis."
  ]
};
/* Niveau d'entente secret d'une paire (1–8) ; 5 si la matrice est
   absente, la paire introuvable ou la valeur hors bornes. */
function relationLevel(aId, bId) {
  const rel = (MJ && MJ.relations && typeof MJ.relations === "object" && !Array.isArray(MJ.relations)) ? MJ.relations : null;
  if (!rel) return 5;
  const v = rel[[aId, bId].sort().join("|")];
  return (Number.isInteger(v) && v >= 1 && v <= 8) ? v : 5;
}
/* ── Fils ouverts : tri, cadre doré, icône carte et phrase de fil
   (demande du joueur, 2027-01-02) ───────────────────────────────
   TOUT est calculé côté appli depuis l'état (P.filsActifs +
   MJ.relations), sans attendre un passage du guetteur : dès qu'un
   fil s'ouvre ou se résout dans l'état adopté, l'affichage suit. */
/* Fils OUVERTS (statut ≠ « resolu ») d'un résident, du plus récent
   au plus ancien (creeLe décroissant). */
function openFilsFor(residentId) {
  return (P.filsActifs || [])
    .filter(f => f && Array.isArray(f.duo) && f.duo.includes(residentId) && f.statut !== "resolu")
    .slice()
    .sort((a, b) => String(b.creeLe || "").localeCompare(String(a.creeLe || "")));
}
function hasOpenFil(residentId) { return openFilsFor(residentId).length > 0; }
/* Phrases de fil, dites par le Pokémon cliqué à propos de l'AUTRE
   membre d'un de ses fils ouverts (rotation — voir filPhraseFor).
   SOURCE PRINCIPALE (correction du joueur, 2027-01-02 au soir :
   « il y a un nombre déjà déterminé de types de fils possibles
   et ce sera toujours les mêmes ??!??! » — NON : la liste des
   types est OUVERTE, le MJ crée le type que l'histoire demande) :
   la phrase PROPRE du fil, écrite par le MJ à sa création dans
   `clicPhrases` ({ idA: « … », idB: « … » }, une réplique à la
   première personne par membre, propre à CETTE histoire-là).
   Les gabarits par type ci-dessous ne servent plus que de REPLI
   pour les fils créés avant l'existence de clicPhrases ; un fil
   sans phrase propre et d'un type inconnu des gabarits n'est pas
   « dicible » : il est sauté, on ne fabrique rien. « XXX » est
   remplacé par le nom affiché du partenaire. */
const FIL_PHRASES = {
  "promesse": "Entre XXX et moi, il y a une promesse. Et elle tient toujours.",
  "dette": "Entre XXX et moi, il y a une dette qui n'est toujours pas réglée.",
  "objet confié": "Entre XXX et moi, il y a un objet confié… il n'a pas encore fini son chemin.",
  "secret partagé": "XXX et moi, on partage un secret. Et il pèse, parfois.",
  "pari en cours": "Mon pari avec XXX n'est pas encore réglé. On verra bien qui rira le dernier.",
  "rendez-vous à venir": "J'ai un rendez-vous qui m'attend avec XXX. Je m'y prépare."
};
/* ROTATION DES PHRASES DE FIL (correction du joueur, 2027-01-02) :
   un Pokémon ayant PLUSIEURS fils ouverts ne dit pas toujours le
   plus récent — la phrase ALTERNE d'une ouverture de bulle à
   l'autre, en parcourant ses fils ouverts du plus récent au plus
   ancien puis en bouclant. La rotation ne parcourt que les fils
   « dicibles » (type connu + partenaire présent) : un fil non
   dicible est sauté en silence, jamais inventé. Compteur en
   mémoire par résident — il repart à zéro au rechargement de
   l'appli, ce qui ne change rien à l'alternance en session. */
const filPhraseRotation = {};
function filPhraseFor(clickedId) {
  const dicibles = [];
  for (const fil of openFilsFor(clickedId)) {
    const otherId = fil.duo.find(id => id !== clickedId);
    const other = otherId ? residentById(otherId) : null;
    if (!other) continue;
    const propre = (fil.clicPhrases && typeof fil.clicPhrases[clickedId] === "string" && fil.clicPhrases[clickedId].trim()) ? fil.clicPhrases[clickedId].trim() : null;
    if (propre) { dicibles.push({ fil, other, text: propre }); continue; }
    const tpl = FIL_PHRASES[fil.type];
    if (tpl) dicibles.push({ fil, other, text: tpl.split("XXX").join(other.name) });
  }
  if (!dicibles.length) return null;
  const idx = (filPhraseRotation[clickedId] || 0) % dicibles.length;
  filPhraseRotation[clickedId] = idx + 1;
  const choix = dicibles[idx];
  return { filId: choix.fil.id, otherId: choix.other.id, text: choix.text };
}
/* Cible du jour d'un résident : déterministe par (date de jeu, id).
   Le paramètre dateStr ne sert qu'aux tests ; en jeu, la journée
   courante fait foi. Renvoie null s'il n'y a aucun autre résident.
   EXCLUSION « parti » (2026-12-03) : les candidats sont filtrés sur
   le statut « resident » — un Pokémon passé « parti » n'est donc
   JAMAIS cible d'une bulle de relation, dès son changement de
   statut (ses paires ne servent à aucun affichage joueur). */
function relationDailyTarget(clickedId, dateStr) {
  const cands = (MJ.residents || []).filter(r => r.id !== clickedId && r.status === "resident").map(r => r.id).sort();
  if (!cands.length) return null;
  const h = costumeHash("relations:" + (dateStr || todayStr()) + ":" + clickedId);
  return cands[h % cands.length];
}
/* Phrase de bulle pour un clic : { targetId, level, text } ou null
   (pas de bulle : village à un résident, cible introuvable…). Le
   niveau n'est exposé QUE pour les tests — jamais affiché.
   Choix de la phrase DÉTERMINISTE (règle du joueur, 2026-12-03) :
   même date de jeu + même paire + même niveau ⇒ même phrase à
   chaque clic de la journée ; le niveau entrant dans le hash, une
   évolution de la relation en cours de journée fait basculer sur la
   phrase déterministe du nouveau niveau (même cible du jour). Le
   paramètre dateStr ne sert qu'aux tests. */
function relationPhraseFor(clickedId, dateStr) {
  const date = dateStr || todayStr();
  const targetId = relationDailyTarget(clickedId, date);
  if (!targetId) return null;
  const target = residentById(targetId);
  if (!target) return null;
  const level = relationLevel(clickedId, targetId);
  const pool = RELATION_PHRASES[level];
  const h = costumeHash("relations-phrase:" + date + ":" + clickedId + ":" + targetId + ":" + level);
  const raw = pool[h % pool.length];
  return { targetId, level, text: raw.split("XXX").join(target.name) };
}
let relationBubbleTimer = null, relationBubbleId = null;
/* Séquence au clic sur un marcheur (demande du joueur, refonte du
   2026-12-20) : la bulle s'affiche 5 s puis s'efface TOUTE SEULE —
   la fiche ne s'ouvre PLUS automatiquement (le joueur aime lire les
   bulles et trouvait la fenêtre imposée à chaque clic plus gênante
   qu'utile). Pour consulter le profil : la petite icône « fiche »
   posée sur la bulle du Pokémon qui parle — un toucher dessus ouvre
   sa fiche. Correctif du 2026-12-26 (demande du joueur) : AUCUN
   verrou pendant la bulle — cliquer un autre Pokémon ferme la bulle
   en cours et ouvre instantanément la sienne (contenu et cible
   remplacés, minuteur de 5 s relancé à zéro). La bulle elle-même
   est en pointer-events:none (styles.css, .okuba-bubble) : seule la
   pastille « fiche » capte le toucher, aucun clic n'est intercepté
   au-dessus des sprites. */
function onWalkerClick(w) {
  const info = filPhraseFor(w.id) || relationPhraseFor(w.id); // fil ouvert : la phrase de fil REMPLACE la phrase de relation (2027-01-02)
  const b = $("#relation-bubble");
  if (!info || !b) { openFiche(w.id); return; }
  relationBubbleId = w.id;
  $("#relation-bubble-name").textContent = w.name;
  $("#relation-bubble-text").textContent = info.text;
  const btn = $("#relation-bubble-fiche");
  paintFicheBtnEvo(btn, w.id); // pastille rouge si ce résident a un badge « ! » actif (2026-12-22)
  if (btn) btn.onclick = e => { e.stopPropagation(); e.preventDefault(); clearTimeout(relationBubbleTimer); b.classList.add("hidden"); openFiche(w.id); };
  const g = walkerGeom(w);
  b.style.left = (g.cx / (COLS * TILE) * 100) + "%";
  b.style.top = ((g.y0 - 8) / (ROWS * TILE) * 100) + "%";
  b.classList.remove("hidden");
  fitVillageBubble(b, ((g.y1 + 10) / (ROWS * TILE) * 100)); // jamais rognée : bascule sous le sprite si besoin (2026-12-04)
  clearTimeout(relationBubbleTimer);
  relationBubbleTimer = setTimeout(() => {
    b.classList.add("hidden");
  }, 5000);
}
/* ── Bâtiments cliquables de la scène (demande du joueur, 2026-12-01 :
   retour aux bâtiments cliquables, le village vertical étant devenu
   assez grand pour des zones tactiles confortables — cela annule le
   choix du 2026-11-30 où seuls les Pokémon l'étaient). Depuis les
   ÉCRANS DE LIEU (2026-12-01), TOUS les bâtiments sont cliquables et
   ouvrent leur écran dédié (voir openLieu plus bas) — c'est le SEUL
   accès aux lieux depuis le village depuis la suppression de la
   grille de boutons sous la carte (2026-12-05, demande du joueur).
   Zone tactile = rectangle du
   lieu élargi d'une tuile de marge de chaque côté, borné au canvas.
   En cas de toucher, les Pokémon en balade gardent la priorité (ils
   sont dessinés par-dessus). ── */
const CLICK_PAD = 1; // tuiles de marge autour du lieu
function zoneRect(r) {
  return {
    x0: Math.max(0, (r.x - CLICK_PAD) * TILE),
    y0: Math.max(0, (r.y - CLICK_PAD) * TILE),
    x1: Math.min(COLS * TILE, (r.x + r.w + CLICK_PAD) * TILE),
    y1: Math.min(ROWS * TILE, (r.y + r.h + CLICK_PAD) * TILE)
  };
}
const CLICK_ZONES = [
  ...BUILDINGS.map(b => ({ lieu: b, rect: zoneRect(b) })),
  { lieu: { id: "pointeuse", nom: "Pointeuse", action: "saisies" }, rect: zoneRect(POINTEUSE) }
];
let zoneFlash = null; // { rect, until } — surlignage doré bref au toucher
function zoneAt(px, py) {
  return CLICK_ZONES.find(z => px >= z.rect.x0 && px <= z.rect.x1 && py >= z.rect.y0 && py <= z.rect.y1) || null;
}
// Points de balade : les nœuds-destinations du réseau de routes
// (WAYPOINT_KEYS, voir le graphe plus haut) — coordonnées conservées
// sous ce nom pour les lecteurs historiques.
const WAYPOINTS = WAYPOINT_KEYS.map(k => RN[k]);
// Taille d'affichage des Pokémon dans la scène : 132 px canvas, soit
// ~67 px à l'écran sur mobile — on distingue enfin qui est qui.
const VILLAGE_SPRITE = 132;
function walkerGeom(w) {
  const cx = w.x * TILE + TILE / 2, cy = w.y * TILE + TILE / 2; // les « pieds » du Pokémon
  return { cx, cy, x0: cx - VILLAGE_SPRITE / 2 - 6, x1: cx + VILLAGE_SPRITE / 2 + 6, y0: cy - VILLAGE_SPRITE + 2, y1: cy + 46 };
}
let walkers = [], villageRAF = null;

/* ── Ambiance selon l'heure (demande du joueur, 2026-12-01) ──
   Le fond de l'écran Village change selon l'heure LOCALE du
   joueur : Jour de 06:00 à 16:59, Crépuscule de 17:00 à 19:59,
   Nuit de 20:00 à 05:59. Les trois fonds ont exactement le même
   layout : seul l'éclairage change. Quand la tranche bascule
   pendant que l'appli est ouverte, la transition se fait en
   FONDU (~1,2 s, dans drawVillage) ; à l'ouverture, le bon fond
   est affiché d'emblée. Forçage pour les tests :
   ?ambiance=jour|crepuscule|nuit dans l'URL, ou
   setAmbiance("nuit") en console.
   La bannière de l'ACCUEIL, elle, n'alterne plus : depuis la
   passe « bannières aquarelle » (2026-12-01), elle affiche en
   permanence l'illustration aquarelle fixe
   assets/banniere-village.png (voir updateBanner). */
const AMBIANCES = {
  jour:       { bg: "assets/village-bg-tall.webp" },
  crepuscule: { bg: "assets/village-bg-crepuscule.webp" },
  nuit:       { bg: "assets/village-bg-nuit.webp" }
};
const bgImgs = {};
for (const k in AMBIANCES) { const im = new Image(); im.src = AMBIANCES[k].bg; bgImgs[k] = im; }
const villageBg = bgImgs.jour; // compat : le fond de jour
let ambianceOverride = null;
function forcedAmbiance() {
  if (ambianceOverride) return ambianceOverride;
  try { const a = new URLSearchParams(location.search).get("ambiance"); if (a && AMBIANCES[a]) return a; } catch (e) {}
  return null;
}
function ambianceForHour(h) { return h >= 6 && h < 17 ? "jour" : (h >= 17 && h < 20 ? "crepuscule" : "nuit"); }
function currentAmbiance() { return forcedAmbiance() || ambianceForHour(tokyoHourNow()); } // heure de Tokyo (lot C1), pas l’heure du téléphone
function setAmbiance(name) { if (AMBIANCES[name]) ambianceOverride = name; }
let bgShown = null, bgFade = null; // bgShown : ambiance affichée ; bgFade : {to, start} pendant le fondu
function updateBanner() {
  /* Ne fait plus rien : la bannière de l'accueil est FIXE
     (illustration aquarelle assets/banniere-village.png, posée
     dans index.html) — elle ne suit plus l'ambiance de l'heure.
     L'alternance jour/crépuscule/nuit ne concerne plus que le
     fond de l'écran Village (drawVillage). Fonction conservée
     car appelée par drawVillage et au démarrage. */
}
document.addEventListener("DOMContentLoaded", () => { if (!bgShown) { bgShown = currentAmbiance(); updateBanner(); } });

/* ── Marche façon HGSS (demande du joueur, démo validée puis
   « Go » explicite le 2026-12-02) ─────────────────────────────
   Les Pokémon du village ne glissent plus avec le sprite statique
   Émeraude : quand une planche « follower » HGSS existe pour leur
   espèce, ils MARCHENT — frames directionnelles (bas / haut /
   profil gauche / profil droit) et cycle de marche calé sur la
   distance parcourue (4 phases par tuile : debout → pas → debout
   → pas miroir pour le haut/bas, l'autre jambe ; debout ↔ pas
   pour les profils). Les trajectoires ne changent pas d'un pixel :
   direction et phase sont DÉDUITES du déplacement réel dans
   stepWalkers, le dessin lit w.dir / w.moving / w.phase.
   Planches : site/assets/hgss/<dex>.png (64×128 = 2 colonnes × 4
   rangées de frames 32×32 ; provenance et extraction :
   work/hgss-followers/README.md). Disponibilité par INDEX
   (assets/hgss/index.json, même patron que les poses de
   chargement : jamais de requête vers un fichier absent, donc
   jamais de 404) ; l'index donne aussi, par espèce, la hauteur
   d'affichage « drawH » calculée pour que le Pokémon garde la
   taille qu'il a aujourd'hui avec le sprite Émeraude (script :
   work/prep-hgss-assets.py). REPLIS : index illisible, espèce
   sans planche ou planche pas encore chargée → sprite statique
   Émeraude, exactement le comportement historique. Chromatiques :
   pas de planche shiny (dans HGSS, le shiny = même image, autre
   palette — indisponible ici) → la planche NORMALE est utilisée,
   sans aucun autre changement d'affichage. Okuba n'est PAS
   concerné : personnage humain, son sprite de balade sur mesure
   (bloc Okuba plus bas) reste tel quel. */
const HGSS_DIR = "assets/hgss/";
let hgssSheets = null;        // { "<dex>": { drawH } } une fois l'index lu ; null = pas encore lu
let hgssSheetsPromise = null;
function getHgssSheets() {
  if (!hgssSheetsPromise) {
    hgssSheetsPromise = fetch(HGSS_DIR + "index.json").then(async res => {
      if (!res.ok) throw new Error("index hgss " + res.status);
      const j = await res.json();
      hgssSheets = (j && j.sheets) || {};
      walkers.forEach(attachHgssSheet); // les marcheurs déjà créés adoptent leur planche
      return hgssSheets;
    }).catch(() => { hgssSheets = {}; return hgssSheets; });
  }
  return hgssSheetsPromise;
}
function attachHgssSheet(w) {
  if (!hgssSheets || !hgssSheets[w.dex]) { w.sheet = null; return; }
  if (w.sheet && w.sheet.dex === w.dex) return;
  const im = new Image();
  im.src = HGSS_DIR + w.dex + ".png";
  w.sheet = { dex: w.dex, img: im, drawH: hgssSheets[w.dex].drawH || VILLAGE_SPRITE };
}
/* Frames [colonne, rangée] dans la planche 64×128 (frames 32×32) :
   colonne 0 = haut (rangées 0-1) puis bas (rangées 2-3) ; colonne 1
   = profil GAUCHE (rangées 0-1, le regard stocké) puis son miroir
   horizontal exact = profil DROIT (rangées 2-3) — voir le README
   des extractions. */
const HGSS_FRAMES = {
  bas:    { debout: [0, 2], pas: [0, 3] },
  haut:   { debout: [0, 0], pas: [0, 1] },
  gauche: { debout: [1, 0], pas: [1, 1] },
  droite: { debout: [1, 2], pas: [1, 3] }
};
/* Frame à dessiner pour un marcheur : { col, row, flip } — flip =
   miroir horizontal au dessin (le « pas miroir » du haut/bas :
   l'autre jambe ; jamais sur les profils, le miroir y changerait
   le sens du regard — la planche contient déjà les deux profils).
   À l'arrêt : la frame « debout » de la dernière direction. */
function hgssFrameFor(w) {
  const F = HGSS_FRAMES[w.dir] || HGSS_FRAMES.bas;
  if (!w.moving) return { col: F.debout[0], row: F.debout[1], flip: false };
  const ph = Math.floor((w.phase || 0) * 4) % 4; // 4 phases par tuile parcourue
  if (ph === 1) return { col: F.pas[0], row: F.pas[1], flip: false };
  if (ph === 3) {
    if (w.dir === "bas" || w.dir === "haut") return { col: F.pas[0], row: F.pas[1], flip: true };
    return { col: F.pas[0], row: F.pas[1], flip: false };
  }
  return { col: F.debout[0], row: F.debout[1], flip: false };
}
/* Dessine le marcheur depuis sa planche HGSS, pieds sur la même
   ligne que le sprite statique (g.cy + 12 + bob − lift). Renvoie
   false si la planche n'est pas utilisable (absente ou pas encore
   chargée) : l'appelant retombe sur le sprite statique. */
function drawWalkerSheet(ctx, w, g, bob, lift) {
  const sh = w.sheet;
  if (!sh || !sh.img.complete || !sh.img.naturalWidth) return false;
  const f = hgssFrameFor(w);
  const H = sh.drawH || VILLAGE_SPRITE;
  const feetY = g.cy + 12 + bob - lift;
  const dx = g.cx - H / 2, dy = feetY - H;
  ctx.save();
  ctx.imageSmoothingEnabled = false; // pixel art net, comme la démo
  if (f.flip) {
    ctx.translate(dx + H, dy); ctx.scale(-1, 1);
    ctx.drawImage(sh.img, f.col * 32, f.row * 32, 32, 32, 0, 0, H, H);
  } else {
    ctx.drawImage(sh.img, f.col * 32, f.row * 32, 32, 32, dx, dy, H, H);
  }
  ctx.restore();
  return true;
}

/* ── DÉPLACEMENTS DES RÉSIDENTS PAR ZONE (décisions du joueur,
   2026-12-05) ─────────────────────────────────────────────────
   Fini le départ groupé depuis la place de la Pointeuse : chaque
   résident présent APPARAÎT devant le lieu de SON axe et déambule
   dans une ZONE LOCALE autour de ce lieu (destinations = nœuds du
   réseau de routes proches du lieu, jamais toute la carte).
   Correspondance axe → lieu : Combat→Dojo, Plante→Jardins,
   Eau→Source, Psy→Bibliothèque, Électrik→Moulin, et les quatre
   axes-pièces de la Maison (Sol→Atelier, Spectre→Chambre,
   Normal→Salon, Feu→Cuisine) partagent la zone « maison » : ils
   apparaissent sur la carte autour du bâtiment de la Maison, mais
   à QUATRE points DISTINCTS (un par pièce : porte principale,
   côté sud sur la rue, côté ouest, côté jardin à l'est) et
   déambulent dans le jardin / la rue de la maison. À L'INTÉRIEUR
   de l'écran Maison, rien ne change : chaque résident reste dans
   SA pièce (pièces des lieux, PLACE_FLOOR — autre système).
   PLAFOND DOUX : au plus ZONE_CAP Pokémon dehors à la fois dans
   une même zone ; les suivants restent « à l'intérieur » de leur
   bâtiment (absents de la carte et non cliquables dessus, mais
   présents partout ailleurs : pièces, missions, fiches — le
   recensement des pièces ne passe pas par les marcheurs). Une
   ROTATION toutes les ZONE_ROTATION_MS échange, dans chaque zone
   pleine, le marcheur dehors depuis le plus longtemps contre le
   premier dedans (file tournante : chacun sort à son tour,
   personne ne « disparaît »). EXCURSIONS : de temps en temps
   (ZONE_EXCURSION_P), un marcheur emprunte les rues pour flâner
   dans une zone VOISINE, puis sa destination suivante le ramène
   dans sa zone. Tout est calculé côté client depuis les fiches
   residents (axis + statut) : aucune écriture, aucun contrat de
   données nouveau. Les Pokémon en mission restent absents
   (residentStatus), Okuba garde sa balade de place, la passe de
   profondeur et le stand bilan sont inchangés. */
const ZONE_CAP = 4;                    // plafond doux : Pokémon dehors simultanément par zone
const ZONE_ROTATION_MS = 150000;       // rotation des zones pleines : toutes les 2 min 30
let ZONE_EXCURSION_P = 0.12;           // probabilité, à chaque nouvelle destination, d'une excursion vers une zone voisine (let : réglable en test)
const SPAWN_JITTER = 0.4;              // décalage aléatoire (tuiles) autour du point d'apparition
/* Point d'apparition par axe : `at` = coordonnées [colonne, rangée]
   devant la porte du lieu ; `node` = nœud du réseau le plus proche,
   point de départ des trajets. Pour la Maison, les 4 points sont
   distincts : porteMaison (porte principale, Atelier/Sol), un point
   de la rue 41 au sud (Chambre/Spectre), rueO41 à l'ouest
   (Salon/Normal) et un point de la rue 41 côté jardin à l'est
   (Cuisine/Feu) — les deux points « rue » sont posés SUR le segment
   mai41–rueC41, donc sur la chaussée dessinée. */
const AXIS_SPAWN = {
  combat:   { zone: "dojo",        at: RN.porteDojo,    node: "porteDojo" },
  plante:   { zone: "jardins",     at: RN.porteJardins, node: "porteJardins" },
  eau:      { zone: "source",      at: RN.porteSource,  node: "porteSource" },
  psy:      { zone: "bibliotheque", at: RN.porteBiblio, node: "porteBiblio" },
  electrik: { zone: "moulin",      at: RN.porteMoulin,  node: "porteMoulin" },
  sol:      { zone: "maison",      at: RN.porteMaison,  node: "porteMaison" },
  spectre:  { zone: "maison",      at: [6.8, 41.4],     node: "mai41" },
  normal:   { zone: "maison",      at: RN.rueO41,       node: "rueO41" },
  feu:      { zone: "maison",      at: [8.8, 41.4],     node: "rueC41" }
};
/* Nœuds de déambulation de chaque zone : uniquement des nœuds
   PROCHES du lieu (la zone se lit d'un coup d'œil sur la carte).
   Les trajets entre deux nœuds d'une même zone restent dans la
   zone (arêtes directes ou via un nœud de la zone). */
const ZONE_NODES = {
  dojo:        ["porteDojo", "doj52", "rueE52", "src52"],
  jardins:     ["porteJardins", "jar52", "jardinsN", "rueO52"],
  source:      ["porteSource", "srcO", "etangN", "etangO", "srcN"],
  bibliotheque: ["porteBiblio", "bib21", "rueE21"],
  moulin:      ["porteMoulin", "mou31", "rueC31"],
  maison:      ["porteMaison", "mai41", "rueO41", "rueC41"],
  place:       ["plPorte", "plS", "plO", "plE", "plNO", "plNE", "plO2", "plE2", "plSortie"] // repli : axe inconnu (comportement historique)
};
/* Rayon de la zone autour de son point d'ancrage (la porte du
   lieu) : distance du nœud de zone le plus éloigné + 1 tuile de
   marge (décalage d'apparition et segments). Sert de référence
   lisible (et aux tests) : la déambulation normale ne le dépasse
   pas ; seules les excursions en sortent, temporairement. */
const ZONE_RADIUS = { dojo: 6.0, jardins: 9.5, source: 7.8, bibliotheque: 4.8, moulin: 4.6, maison: 8.9, place: 10.1 };
const ZONE_NEIGHBORS = {
  dojo: ["source", "jardins"], source: ["dojo"], jardins: ["dojo", "maison"],
  maison: ["jardins", "moulin"], moulin: ["maison", "bibliotheque"], bibliotheque: ["moulin"], place: []
};
let zoneRosters = {};        // zone -> file tournante de TOUS ses marcheurs (dehors puis dedans, dans l'ordre de sortie)
let lastZoneRotation = null; // performance.now() de la dernière rotation (null = pas encore initialisé)
function walkerSpawnOf(r) { return AXIS_SPAWN[r.axis] || { zone: "place", at: RN.plPorte, node: "plPorte" }; }
/* (Re)place un marcheur à son point d'apparition, avec le léger
   décalage aléatoire prévu autour de la porte de son lieu. */
function placeWalkerAtSpawn(w) {
  const j = () => (Math.random() * 2 - 1) * SPAWN_JITTER;
  w.x = w.spawnAt[0] + j(); w.y = w.spawnAt[1] + j();
  w.tx = w.x; w.ty = w.y; w.px = w.x; w.py = w.y;
  w.node = NI[w.spawnNode]; w.destNode = w.node; w.destZone = w.zone;
  w.path = []; w.away = false;
  w.wait = Math.random() * 200;
}
function makeVillageWalker(r) {
  const sp = walkerSpawnOf(r);
  const w = { id: r.id, dex: r.dex, name: r.name, flying: residentIsFlying(r),
              zone: sp.zone, spawnAt: sp.at, spawnNode: sp.node, inside: false, away: false, destZone: sp.zone,
              x: sp.at[0], y: sp.at[1], tx: sp.at[0], ty: sp.at[1], node: NI[sp.node], destNode: NI[sp.node], path: [], wait: 0, img: null,
              dir: "bas", moving: false, phase: 0, px: sp.at[0], py: sp.at[1], sheet: null };
  placeWalkerAtSpawn(w);
  const im = new Image(); im.crossOrigin = "anonymous"; im.src = villageSprite(r.dex); w.img = im;
  attachHgssSheet(w); // planche déjà connue (index lu) ; sinon getHgssSheets la rattachera
  return w;
}
function initWalkers() {
  const all = MJ.residents.filter(r => residentStatus(r.id) === "resident").map(makeVillageWalker);
  zoneRosters = {};
  for (const w of all) (zoneRosters[w.zone] = zoneRosters[w.zone] || []).push(w);
  walkers = [];
  for (const z in zoneRosters) zoneRosters[z].forEach((w, i) => {
    w.inside = i >= ZONE_CAP; // plafond doux : les suivants restent à l'intérieur
    if (!w.inside) walkers.push(w);
  });
  lastZoneRotation = performance.now();
  getHgssSheets();
}
/* Rotation des zones pleines : la file de chaque zone pleine
   avance d'un cran — le marcheur dehors depuis le plus longtemps
   rentre, le premier dedans sort à son point d'apparition. Les
   zones à ZONE_CAP résidents ou moins ne tournent jamais. */
function rotateZones() {
  for (const z in zoneRosters) {
    const q = zoneRosters[z];
    if (!q || q.length <= ZONE_CAP) continue;
    q.push(q.shift());
    const out = new Set(q.slice(0, ZONE_CAP));
    for (const w of q) {
      if (out.has(w) && w.inside) { w.inside = false; placeWalkerAtSpawn(w); attachHgssSheet(w); walkers.push(w); }
      else if (!out.has(w) && !w.inside) {
        w.inside = true; w.path = [];
        const i = walkers.indexOf(w); if (i >= 0) walkers.splice(i, 1);
      }
    }
  }
}
function residentStatus(id) {
  const m = Object.entries(P.missions).find(([, v]) => v.status === "encours" && missionTeam(v).includes(id));
  if (m) return "mission";
  const r = residentById(id);
  return (r && r.status === "parti") ? "parti" : "resident";
}
/* Assignable aux missions : résident au village SEULEMENT — un
   « parti » a quitté le village, il ne part plus en mission (et
   « en mission » rend indisponible). */
const missionAssignable = r => residentStatus(r.id) === "resident";
/* Pastille de statut des fiches (Registre, fiche détail) : le
   statut « parti » a SA pastille, distincte. */
function statusPillHTML(r) {
  const st = residentStatus(r.id);
  if (st === "mission") return `<span class="status-pill mission">En mission</span>${retourPillHTML(r.id)}`;
  if (st === "parti") return `<span class="status-pill parti">Parti</span>`;
  return `<span class="status-pill">Au village</span>`;
}
/* Équipe d'une mission, quel que soit le format d'état : nouveau
   format `team: [ids]` ; ancien format `assignee: id` (missions
   lancées avant les missions d'équipe) lu comme une équipe d'un seul
   Pokémon. Le nouveau format écrit AUSSI `assignee` (= premier membre)
   pour les lecteurs restés sur l'ancien schéma. */
function missionTeam(st) {
  if (!st) return [];
  if (Array.isArray(st.team) && st.team.length) return st.team;
  return st.assignee ? [st.assignee] : [];
}
/* ── Retour de mission sur les fiches (demande du joueur, 2026-12-01) ──
   À côté du badge « En mission » (Registre, fiche détail), le
   temps restant avant le retour du Pokémon, calculé
   depuis l'horodatage de fin (endsAt) de son assignation en cours :
   « revient dans 2 h 14 » au-delà d'une heure, « revient dans
   47 min » en dessous ; mission échue mais pas encore basculée par
   le ticker : « Mission terminée ». Recalculé à chaque rendu, et
   rafraîchi chaque seconde sans re-render par le ticker des comptes
   à rebours (les pastilles .retour-pill portent data-retour-ends-at). */
function missionRetourSt(id) {
  const e = Object.entries(P.missions).find(([, v]) => v.status === "encours" && missionTeam(v).includes(id));
  return e ? e[1] : null;
}
function fmtRetour(leftMs) {
  if (leftMs <= 0) return "Mission terminée";
  const mins = Math.max(1, Math.ceil(leftMs / 60000));
  if (mins >= 60) return `revient dans ${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, "0")}`;
  return `revient dans ${mins} min`;
}
function retourPillHTML(id) {
  const st = missionRetourSt(id);
  if (!st || !st.endsAt) return "";
  const left = st.endsAt - Date.now();
  return ` <span class="retour-pill${left <= 0 ? " done" : ""}" data-retour-ends-at="${st.endsAt}">${fmtRetour(left)}</span>`;
}
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function drawNamePill(ctx, cx, y, text) {
  ctx.font = "bold 17px 'Segoe UI', sans-serif";
  const w = ctx.measureText(text).width + 24;
  ctx.fillStyle = "rgba(24,32,52,.82)";
  roundRectPath(ctx, cx - w / 2, y, w, 26, 13); ctx.fill();
  ctx.strokeStyle = "rgba(233,206,122,.75)"; ctx.lineWidth = 1.5;
  roundRectPath(ctx, cx - w / 2, y, w, 26, 13); ctx.stroke();
  ctx.fillStyle = "#FAF5E9"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(text, cx, y + 13.5);
  ctx.textBaseline = "alphabetic";
}
function drawVillage() {
  const cv = $("#village-canvas"); if (!cv) return;
  const ctx = cv.getContext("2d");
  const nowMs = performance.now();
  // fond : l'ambiance de l'heure (jour / crépuscule / nuit), avec
  // FONDU quand la tranche change pendant que l'appli est ouverte
  // (repli : herbe unie tant qu'aucune image n'est chargée)
  const target = currentAmbiance();
  if (!bgShown) { bgShown = (bgImgs[target].complete && bgImgs[target].naturalWidth) ? target : "jour"; updateBanner(); }
  if (target !== bgShown && !bgFade && bgImgs[target].complete && bgImgs[target].naturalWidth) bgFade = { to: target, start: nowMs };
  const baseImg = bgImgs[bgShown];
  if (baseImg && baseImg.complete && baseImg.naturalWidth) ctx.drawImage(baseImg, 0, 0, COLS * TILE, ROWS * TILE);
  else { ctx.fillStyle = "#79A85B"; ctx.fillRect(0, 0, COLS * TILE, ROWS * TILE); }
  if (bgFade) {
    const a = Math.min(1, (nowMs - bgFade.start) / 1200);
    const im = bgImgs[bgFade.to];
    if (im && im.complete && im.naturalWidth) { ctx.save(); ctx.globalAlpha = a; ctx.drawImage(im, 0, 0, COLS * TILE, ROWS * TILE); ctx.restore(); }
    if (a >= 1) { bgShown = bgFade.to; bgFade = null; updateBanner(); }
  }
  // pastilles de nom des lieux (décoratives, dessinées pour tous les
  // lieux, cliquables ou non)
  for (const b of BUILDINGS) {
    const px = b.x * TILE, py = b.y * TILE, pw = b.w * TILE, ph = b.h * TILE;
    drawNamePill(ctx, px + pw / 2, py + ph - 21, b.nom);
  }
  const px = POINTEUSE.x * TILE, py = POINTEUSE.y * TILE;
  drawNamePill(ctx, px + POINTEUSE.w * TILE / 2, py + POINTEUSE.h * TILE - 21, "Pointeuse");
  // retour visuel au toucher d'un bâtiment cliquable : surlignage
  // doré bref sur toute la zone tactile (posé par le pointerdown)
  if (zoneFlash && performance.now() < zoneFlash.until) {
    const r = zoneFlash.rect;
    ctx.fillStyle = "rgba(233,206,122,.22)";
    roundRectPath(ctx, r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0, 18); ctx.fill();
    ctx.strokeStyle = "rgba(233,206,122,.9)"; ctx.lineWidth = 4;
    roundRectPath(ctx, r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0, 18); ctx.stroke();
  } else zoneFlash = null;
  // habitants en balade (sprites officiels GRAND FORMAT, par-dessus
  // le décor) + étiquette de nom lisible d'un coup d'œil.
  // PASSE DE PROFONDEUR (2026-12-05) : marcheurs, Okuba et le stand
  // Bilan sont dessinés TRIÉS PAR LEUR LIGNE DE PIEDS (y croissant) —
  // chacun passe devant ou derrière les autres selon sa position
  // sur la carte, comme dans les jeux dont elle s'inspire.
  const now = performance.now();
  const drawList = [];
  for (const w of walkers) {
    const g = walkerGeom(w);
    drawList.push({ y: g.cy, draw: () => {
      const bob = Math.sin(now / 180 + w.x) * 3;
      // TYPE VOL : ombre portée au sol et sprite en altitude — on
      // LIT le vol d'un coup d'œil, le Pokémon survole les toits.
      const lift = w.flying ? 36 + Math.sin(now / 320 + w.y) * 5 : 0;
      if (w.flying) {
        ctx.fillStyle = "rgba(20,26,40,.28)";
        ctx.beginPath(); ctx.ellipse(g.cx, g.cy + 10, 34, 10, 0, 0, Math.PI * 2); ctx.fill();
      }
      // Marche HGSS si une planche existe pour l'espèce, sinon le
      // sprite statique Émeraude historique (même dessin qu'avant).
      if (!drawWalkerSheet(ctx, w, g, bob, lift)) {
        if (w.img && w.img.complete && w.img.naturalWidth) ctx.drawImage(w.img, g.cx - VILLAGE_SPRITE / 2, g.cy - VILLAGE_SPRITE + 12 + bob - lift, VILLAGE_SPRITE, VILLAGE_SPRITE);
      }
      ctx.font = "bold 21px 'Segoe UI', sans-serif";
      const label = w.name, lw = ctx.measureText(label).width + 22;
      ctx.fillStyle = "rgba(24,32,52,.78)";
      roundRectPath(ctx, g.cx - lw / 2, g.cy + 12, lw, 30, 15); ctx.fill();
      ctx.strokeStyle = "rgba(233,206,122,.8)"; ctx.lineWidth = 1.5;
      roundRectPath(ctx, g.cx - lw / 2, g.cy + 12, lw, 30, 15); ctx.stroke();
      ctx.fillStyle = "#FAF5E9"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(label, g.cx, g.cy + 27);
      ctx.textBaseline = "alphabetic";
      // ICÔNE FIL OUVERT (demande du joueur, 2027-01-02) : une
      // petite bulle 💬 au-dessus de la tête de tout résident qui a
      // un fil en cours — calculé depuis P.filsActifs à chaque
      // image, donc toujours à jour sans passage du guetteur.
      if (hasOpenFil(w.id)) {
        ctx.font = "30px 'Segoe UI', sans-serif";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText("💬", g.cx, g.cy - VILLAGE_SPRITE + bob - lift - 4);
        ctx.textBaseline = "alphabetic";
      }
    } });
  }
  // Okuba : même traitement que les Pokémon (taille, bobbing,
  // étiquette) — purement décoratif.
  if (okubaWalker) {
    const w = okubaWalker;
    const cx = w.x * TILE + TILE / 2, cy = w.y * TILE + TILE / 2;
    drawList.push({ y: cy, draw: () => {
      const bob = Math.sin(now / 180 + w.x) * 3;
      if (w.img && w.img.complete && w.img.naturalWidth) ctx.drawImage(w.img, cx - VILLAGE_SPRITE / 2, cy - VILLAGE_SPRITE + 12 + bob, VILLAGE_SPRITE, VILLAGE_SPRITE);
      ctx.font = "bold 21px 'Segoe UI', sans-serif";
      const label = w.name, lw = ctx.measureText(label).width + 22;
      ctx.fillStyle = "rgba(24,32,52,.78)";
      roundRectPath(ctx, cx - lw / 2, cy + 12, lw, 30, 15); ctx.fill();
      ctx.strokeStyle = "rgba(233,206,122,.8)"; ctx.lineWidth = 1.5;
      roundRectPath(ctx, cx - lw / 2, cy + 12, lw, 30, 15); ctx.stroke();
      ctx.fillStyle = "#FAF5E9"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(label, cx, cy + 27);
      ctx.textBaseline = "alphabetic";
    } });
  }
  // Le stand Bilan de l'Institut : dessiné seulement si un bilan
  // non regardé attend (voir bilanStandEntry) ; sa clé de tri est
  // la ligne des pieds de la table.
  const standRect = bilanStandEntry() ? bilanStandRect() : null;
  if (standRect) {
    drawList.push({ y: standRect.feetY, draw: () => {
      ctx.drawImage(bilanStandImg, standRect.x0, standRect.y0, standRect.x1 - standRect.x0, standRect.y1 - standRect.y0);
    } });
  }
  drawList.sort((a, b) => a.y - b.y);
  for (const item of drawList) item.draw();
  updateQuizBadge(); // badge « ! » du quiz d'Okuba : suit le marcheur, visible seulement si un quiz est prêt
  updateEvoBadges(); // badge « ! » d'évolution : suit chaque habitant dont le bouton d'évolution est actif (evolutionButtonState)
}
const WALK_SPEED = .032; // tuiles par image (~1,9 tuile/s à 60 i/s)
/* Choix d'une nouvelle destination pour un habitant : un nœud de
   SA zone (déambulation locale autour de son lieu), différent du
   nœud courant. De temps en temps (ZONE_EXCURSION_P), la
   destination est tirée dans une zone VOISINE : le marcheur part
   flâner là-bas (w.away), et son choix suivant le ramène chez lui.
   Au sol, le trajet est calculé sur le graphe (findRoadPath) ;
   en vol, la destination suffit — le trajet sera une ligne
   droite. */
function chooseWalkerDest(w) {
  const home = w.zone || "place";
  let targetZone = home;
  if (!w.away && Math.random() < ZONE_EXCURSION_P && (ZONE_NEIGHBORS[home] || []).length) {
    const nz = ZONE_NEIGHBORS[home];
    targetZone = nz[Math.floor(Math.random() * nz.length)];
  }
  const keys = ZONE_NODES[targetZone] || ZONE_NODES.place;
  let dest = w.node, guard = 0;
  do { dest = NI[keys[Math.floor(Math.random() * keys.length)]]; } while (dest === w.node && keys.length > 1 && ++guard < 12);
  if (dest === w.node && keys.length > 1) return false; // tirage malchanceux : on réessaiera après une pause
  w.destNode = dest;
  w.destZone = targetZone;
  w.away = targetZone !== home;
  if (w.flying) { w.path = null; return true; }
  const from = (typeof w.node === "number") ? w.node : nearestRoadNode(w.x, w.y, null);
  const path = findRoadPath(from, dest);
  if (!path) return false;
  w.path = path.slice(1);
  return true;
}
function stepWalkers() {
  // Rotation des zones pleines (plafond doux) : contrôlée à chaque
  // image, déclenchée toutes les ZONE_ROTATION_MS.
  const rotNow = performance.now();
  if (lastZoneRotation === null) lastZoneRotation = rotNow;
  else if (rotNow - lastZoneRotation >= ZONE_ROTATION_MS) { lastZoneRotation = rotNow; rotateZones(); }
  for (const w of walkers) {
    // Animation de marche HGSS : direction et phase déduites du
    // déplacement réel depuis le pas précédent — on ne fait que
    // LIRE le mouvement, les trajectoires sont inchangées. L'axe
    // dominant donne la direction ; la phase cumule la distance
    // (en tuiles) pour caler le cycle sur le sol.
    const mdx = w.x - (w.px ?? w.x), mdy = w.y - (w.py ?? w.y);
    const md = Math.hypot(mdx, mdy);
    if (md > 0.0005) {
      w.moving = true;
      w.phase = (w.phase || 0) + md;
      if (Math.abs(mdx) > Math.abs(mdy)) w.dir = mdx > 0 ? "droite" : "gauche";
      else if (mdy !== 0) w.dir = mdy > 0 ? "bas" : "haut";
    } else w.moving = false;
    w.px = w.x; w.py = w.y;
    if (w.wait > 0) { w.wait--; continue; }
    if (w.flying) {
      // VOL LIBRE : ligne droite vers la destination, au-dessus
      // des toits, des arbres et de l'étang — aucun graphe.
      if (w.destNode === w.node || !w.path && w.destNode === undefined) { if (!chooseWalkerDest(w)) { w.wait = 200; continue; } }
      const t = ROAD_NODES[w.destNode];
      w.tx = t[0]; w.ty = t[1];
      const dx = t[0] - w.x, dy = t[1] - w.y, d = Math.hypot(dx, dy);
      if (d < .08) { w.node = w.destNode; if (w.destZone === w.zone) w.away = false; w.wait = 120 + Math.random() * 300; }
      else { const s = Math.min(WALK_SPEED * 1.25, d); w.x += dx / d * s; w.y += dy / d * s; }
      continue;
    }
    // AU SOL : uniquement le long du réseau de routes.
    if (!w.path || !w.path.length) { if (!chooseWalkerDest(w)) { w.wait = 200; continue; } if (!w.path.length) { w.node = w.destNode; w.wait = 120 + Math.random() * 300; continue; } }
    if (stepAlongPath(w, WALK_SPEED)) { w.node = w.destNode; if (w.destZone === w.zone) w.away = false; w.wait = 120 + Math.random() * 300; }
  }
}
function startVillageAnim() {
  initWalkers();
  initOkuba();
  const loop = () => { stepWalkers(); stepOkuba(); drawVillage(); villageRAF = requestAnimationFrame(loop); };
  if (!villageRAF) loop();
}
function stopVillageAnim() { if (villageRAF) cancelAnimationFrame(villageRAF); villageRAF = null; }
/* Conversion coordonnées client → coordonnées canvas (720×2160). */
function canvasPoint(cx, cy) {
  const cv = $("#village-canvas"), r = cv.getBoundingClientRect();
  return { px: (cx - r.left) / r.width * COLS * TILE, py: (cy - r.top) / r.height * ROWS * TILE };
}
/* Hit-test des Pokémon en balade : la zone couvre le sprite (grand
   format) et son étiquette de nom ; en cas de chevauchement, le
   Pokémon le plus proche du point touché gagne. Les Pokémon ont la
   priorité sur les zones de bâtiments (dessinés par-dessus). */
function walkerAt(cx, cy) {
  const { px, py } = canvasPoint(cx, cy);
  let best = null, bestD = Infinity;
  for (const w of walkers) {
    const g = walkerGeom(w);
    const lift = w.flying ? 36 : 0; // le sprite d'un Pokémon en vol est dessiné en altitude : la boîte suit
    if (px >= g.x0 && px <= g.x1 && py >= g.y0 - lift && py <= g.y1 - lift + 40) {
      const d = Math.hypot(px - g.cx, py - (g.cy - VILLAGE_SPRITE / 2));
      if (d < bestD) { bestD = d; best = w; }
    }
  }
  return best;
}
/* ── Bloc d'informations PARTAGÉ des fiches d'habitant (2026-12-02) ──
   UNE seule source pour les lignes d'information d'un habitant —
   N°, Espèce, Type, Compétence(s) (naissance + 2ᵉ compétence du
   jalon 1, marqueur ★ Expertise du jalon 2 — voir ficheSkillRowHTML),
   Caractère (révélé via
   caractereRevele(), sinon « Inconnu ») et la checklist de jalon —
   utilisée par la fiche du Registre (renderRegistre) ET par la
   modale ouverte depuis la carte (openFiche) : les deux fiches sont
   strictement identiques, une divergence est impossible. Seuls
   l'en-tête (sprite, nom, statut, note d'arrivée) et la note
   d'arrivée en pied de fiche Registre restent propres à chaque
   surface. */
/* Ligne « Compétence » d'une fiche (2026-12-22) : nom de la
   compétence, jauge de niveau, et — si c'est ELLE qui détient
   l'Expertise gagnée au jalon 2 (champ `expertise` de la fiche =
   nom de la compétence) — le marqueur « ★ Expertise ». Règle du
   joueur (2026-12-22) : « Si il y a un vrai gain il faut qu'il
   soit visible sur la fiche de perso » — avant ce correctif, la
   fiche ne montrait QUE la compétence de naissance : la 2ᵉ
   compétence (gain du jalon 1) et l'Expertise (gain du jalon 2)
   existaient en données et comptaient en mission, mais le joueur
   ne les voyait nulle part. */
function ficheSkillRowHTML(label, name, lvl, isExpertise) {
  const n = Math.max(0, Math.min(3, lvl || 1));
  return `<p class="fiche-row"><span class="fiche-label">${label}</span><span><strong>${name}</strong> <span class="skill-dots">${"●".repeat(n)}${"○".repeat(3 - n)}</span> niv. ${n}/3${isExpertise ? ` <span class="expertise-tag">★ Expertise</span>` : ""}</span></p>`;
}
function ficheInfoHTML(r) {
  /* Niveau de la 2ᵉ compétence : AUCUN suivi dédié n'existe sur
     les fiches réelles (pas de champ skill2Level, pas de compteur
     XP par compétence — seul parcours.xp total est tenu, constaté
     en base le 2026-12-22 sur les 6 fiches portant un skill2).
     Le niveau affiché est donc celui du barème MJ au moment du
     gain : une compétence nouvellement détenue démarre au
     niveau 1 (0 XP dans son compteur, seuils 10/50 XP ensuite) ;
     si le MJ pose un jour un champ skill2Level, il est lu ici. */
  const lvl2 = r.skill2Level || 1;
  return `
      <p class="fiche-row"><span class="fiche-label">N°</span><span>${String(r.dex).padStart(3, "0")}</span></p>
      <p class="fiche-row"><span class="fiche-label">Espèce</span><span>${r.species}</span></p>
      <p class="fiche-row"><span class="fiche-label">Type</span><span>${axisIcon(r.axis, "ti-sm")} ${(MJ.gauges[r.axis] || {}).label || r.axis} · ${(MJ.gauges[r.axis] || {}).lieu || ""}</span></p>
      ${ficheSkillRowHTML("Compétence", r.skill, r.skillLevel, !!(r.expertise && r.expertise === r.skill))}
      ${r.skill2 ? ficheSkillRowHTML("2ᵉ compétence", r.skill2, lvl2, !!(r.expertise && r.expertise === r.skill2)) : ""}
      <p class="fiche-row"><span class="fiche-label">Caractère</span><span>${caractereRevele(r) ? r.caracterePublic : "Inconnu"}</span></p>
      ${r.feteTitle && r.feteTitle.title ? `<p class="fiche-row"><span class="fiche-label">Titre de fête</span><span>🎉 ${r.feteTitle.title}</span></p>` : ""}
      ${jalonChecklistHTML(r)}`;
}
/* ── Fiche d'habitant (modale, même contenu que la fiche du Registre) ── */
function openFiche(id) {
  const r = residentById(id);
  if (!r) return;
  const st = residentStatus(r.id);
  $("#fiche-content").innerHTML = `
    <div class="fiche-modal">
      <div class="fiche-modal-top">
        <img class="fiche-sprite" src="${villageSprite(r.dex)}" alt="${r.name}">
        <div>
          <h4>${r.name}</h4>
          ${statusPillHTML(r)}
          <p class="res-note">${r.arrivedNote}</p>${st === "parti" ? `<p class="res-note">Il a quitté le village — ses lettres arrivent à la boîte aux lettres. Il reste au Registre pour toujours.</p>` : ""}
        </div>
      </div>
      ${ficheInfoHTML(r)}
    </div>`;
  $("#fiche-overlay").classList.remove("hidden");
}
function closeFiche() { $("#fiche-overlay").classList.add("hidden"); }
$("#btn-close-fiche").addEventListener("click", closeFiche);
$("#btn-close-letter").addEventListener("click", closeLetter);
$("#letter-overlay").addEventListener("click", e => { if (e.target.id === "letter-overlay") closeLetter(); });
$("#fiche-overlay").addEventListener("click", e => { if (e.target.id === "fiche-overlay") closeFiche(); });
function lieuAction(b) {
  if (!b) return;
  // Tous les lieux ouvrent leur ÉCRAN DE LIEU dédié (sans la carte) —
  // SAUF la Pointeuse : POINTEUSE DIRECTE (demande du joueur,
  // 2026-12-02) : il n'y a rien d'autre à y faire que pointer, donc
  // le clic sur le bâtiment de la carte ouvre
  // DIRECTEMENT l'écran des saisies du jour, sans écran intermédiaire.
  // L'écran de lieu « pointeuse » d'openLieu n'est plus atteignable
  // par la navigation (code conservé, aucun chemin n'y mène).
  switch (b.action) {
    case "saisies": showScreen("saisies"); break;
    case "missions": openLieu("maisonCommune"); break;
    case "boutique": openLieu("boutique"); break;
    case "saisie-combat": openLieu("dojo"); break;
    case "saisie-plante": openLieu("jardins"); break;
    case "saisie-eau": openLieu("source"); break;
    case "saisie-psy": openLieu("bibliotheque"); break;
    case "chantier": openLieu(b.id); break;
  }
}

/* ═══════════════ ÉCRANS DE LIEU (demande du joueur, 2026-12-01) ═══════════════
   Cliquer un lieu sur la carte ouvre un écran DÉDIÉ, sans la
   carte : grande illustration du lieu en en-tête (recadrage du fond
   du village aux coordonnées du bâtiment, assets/lieux/<id>.png —
   work/gen-lieux.py), couleur d'accent propre au lieu, habitants
   présents, et le contenu du lieu (pointages à la Pointeuse,
   missions à la Maison Commune, boutique au Bazar, jauge et
   pointage d'axe dans les lieux d'axe, notice pour les chantiers).
   Boutons « Retour au village » en HAUT et en BAS de l'écran.
   Les panneaux riches (boutique, liste des missions) sont DÉPLACÉS
   dans l'écran de lieu le temps de la visite, puis remis à leur
   place d'origine dès qu'on le quitte (restoreLieuPanels, appelée
   par showScreen pour tout écran autre que le lieu). Depuis le
   2026-12-02, les CARTES DE POINTAGE des lieux d'axe suivent le
   même chemin (LIEU_META.cards, déplacées depuis l'écran des
   saisies) : le joueur pointe sur place, sans redirection vers la
   Pointeuse — composant unique, donc mêmes verrous et mêmes effets
   des deux côtés. */
const LIEU_META = {
  pointeuse:     { accent: "#2E3A52", deco: "okuba-02.png", tagline: "Le poste d'Okuba. C'est ici que tes journées réelles deviennent des points pour le village." },
  maisonCommune: { accent: "#C9A227", deco: "okuba-20.png", tagline: "Le tableau des missions du village : qui part, pour quoi, combien de temps — et les Potins à la clé." },
  boutique:      { accent: "#C96F4A", tagline: "Le Bazar. Les Potins s'y échangent contre des scènes entre habitants, écrites par le MJ." },
  dojo:          { accent: "#DD3A5F", deco: "okuba-19.png", tagline: "Le repaire de l'axe Combat. L'effort pointé ici fait grandir les plus costauds du village.", axis: "combat", card: "#card-combat", cards: ["#card-combat"] },
  jardins:       { accent: "#4CAE50", deco: "okuba-06.png", tagline: "L'axe Plante veille sur tes repas : l'équilibre de la journée y devient sève.", axis: "plante", card: "#card-plante", cards: ["#card-plante", "#card-meal-journal", "#provisional-card"] },
  source:        { accent: "#3585E0", deco: "okuba-10.png", tagline: "L'axe Eau. Une boisson non sucrée pointée, et la Source chante un peu plus fort.", axis: "eau", card: "#card-eau", cards: ["#card-eau"] },
  bibliotheque:  { accent: "#F0567A", deco: "okuba-13.png", tagline: "L'axe Psy. Tes études de japonais y remplissent les rayonnages, une page à la fois.", axis: "psy", card: "#card-psy", cards: ["#card-psy"] },
  moulin:        { accent: "#DC7F36", deco: "okuba-01.png", tagline: "Un chantier, pour l'instant : le moulin se construira par le Grand Chantier du tableau des missions." },
  maisonJoueur:  { accent: "#8FA98F", deco: "okuba-01.png", tagline: "Ta maison : quatre pièces à aménager, une par axe — chacune s'ouvrira à la fin de son Grand Chantier." },
  /* PIÈCES DE LA MAISON (changement de direction du joueur,
     2026-12-02 : aucun nouveau bâtiment sur la carte — la Maison du
     joueur est un HUB de pièces). Chaque pièce est un écran de lieu
     comme les autres : carte jauge « Chemin » en haut (lieuGaugeAxis
     lit meta.axis), panneau de pointage de son axe déplacé depuis
     les saisies, bouton Pokédex de l'axe. Leurs illustrations de
     menu vivent dans le hub (assets/maison/) ; depuis l'harmonisation
     Bible Graphique (écart n°1, 2026-12-03), chaque pièce a AUSSI son
     intérieur illustré (assets/interieurs/), affiché en bannière de
     son écran une fois la pièce débloquée — noHero ne sert plus qu'à
     l'écran d'état VERROUILLÉ. La cuisine (Feu) n'a AUCUN panneau :
     noPanel — le MJ juge les repas maison à la clôture. */
  atelier:       { accent: "#C08552", deco: "okuba-01.png", tagline: "L'atelier de la maison : c'est ici que les gros efforts de la maison prennent forme.", axis: "sol", card: "#card-sol", cards: ["#card-sol"], piece: true, noHero: true },
  chambre:       { accent: "#6C5B9E", deco: "okuba-10.png", tagline: "La chambre : le royaume des nuits du village, veillé par son habitant le plus nocturne.", axis: "spectre", card: "#card-spectre", cards: ["#card-spectre"], piece: true, noHero: true },
  salon:         { accent: "#A8A090", deco: "okuba-20.png", tagline: "Le salon : les nouvelles des proches y arrivent, et l'énergie du jour s'y dépose en douceur.", axis: "normal", card: "#card-normal", cards: ["#card-normal"], piece: true, noHero: true },
  cuisine:       { accent: "#F07B3F", deco: "okuba-06.png", tagline: "La cuisine : les plats maison y mijotent — et le MJ les juge le soir, sans que tu aies rien à pointer ici.", axis: "feu", cards: [], piece: true, noHero: true, noPanel: true }
};
/* INTÉRIEURS ILLUSTRÉS DES LIEUX (harmonisation Bible Graphique,
   écart n°1 — le seul écart FORT de l'audit du 2026-12-02, corrigé
   le 2026-12-03) : chaque lieu listé ici a une illustration
   d'INTÉRIEUR riche (assets/interieurs/<id>.webp, 2240×1120, pixel
   art même main que le menu maison), affichée comme bannière du
   gabarit d'écran de lieu à la place des anciens petits extérieurs
   pixel-art de assets/lieux/ (146–363 px, étirés jusqu'à ×4,8).
   Les lieux absents de la liste (Pointeuse, Maison du joueur)
   gardent leur illustration historique. */
const LIEU_INTERIEURS = new Set(["dojo", "jardins", "source", "bibliotheque", "boutique", "maisonCommune", "moulin", "atelier", "chambre", "salon", "cuisine"]);
/* Les pièces du hub de la Maison du joueur, dans l'ordre du menu
   (zigzag droite/gauche) — illustrations définitives fournies par
   le joueur : assets/maison/<id>.jpg. Le nom, le sous-titre et le
   médaillon de type sont rendus en HTML par-dessus l'illustration
   (voir openLieu, branche maisonJoueur). */
const MAISON_ROOMS = [
  { id: "cuisine", nom: "La cuisine", axis: "feu", axisLabel: "Feu", desc: "Les repas faits maison", chantierId: "chantier-cuisine", chantierTitre: "GRAND CHANTIER — Aménager la cuisine" },
  { id: "chambre", nom: "La chambre", axis: "spectre", axisLabel: "Spectre", desc: "Tes nuits de sommeil", chantierId: "chantier-chambre", chantierTitre: "GRAND CHANTIER — Aménager la chambre" },
  { id: "salon", nom: "Le salon", axis: "normal", axisLabel: "Normal", desc: "Reprendre contact avec tes proches", chantierId: "chantier-salon", chantierTitre: "GRAND CHANTIER — Aménager le salon" },
  { id: "atelier", nom: "L'atelier", axis: "sol", axisLabel: "Sol", desc: "Les gros efforts pour la maison", chantierId: "chantier-maison-joueur", chantierTitre: "GRAND CHANTIER — Aménager la maison du joueur" }
];
/* Au moins une pièce débloquée ? (Le hub, lui, est TOUJOURS ouvert
   — ajustement du joueur, 2026-12-02 : les pièces s'affichent dès
   maintenant, en état verrouillé tant que leur axe ne l'est pas.) */
function maisonHubActive() { return MAISON_ROOMS.some(r => axisUnlocked(r.axis)); }
/* Métadonnées EFFECTIVES d'un lieu : pour le Moulin, la bascule
   chantier → lieu actif est PILOTÉE PAR LES DONNÉES (présence de la
   jauge Électrik dans MJ.gauges) — aucun code à changer au
   déblocage : le même écran devient le lieu de l'axe, avec sa carte
   jauge, son panneau Marche du jour et son bouton Pokédex. */
function lieuMetaFor(id) {
  const base = LIEU_META[id] || { accent: "#2E3A52", tagline: "" };
  if (id === "moulin" && axisUnlocked("electrik")) {
    return { ...base, tagline: "Le moulin tourne ! L'axe Électrik y convertit tes pas en courant pour tout le village.", axis: "electrik", card: "#card-electrik", cards: ["#card-electrik"] };
  }
  return base;
}
/* État des bâtiments selon les déblocages (noms sur la carte) :
   recalculé à chaque rendu des panneaux du village — purement
   cosmétique, la logique vit dans lieuMetaFor / maisonHubActive.
   (La grille de boutons des lieux sous la carte — pastille
   « Chantier » de la puce du Moulin et cartes des pièces
   débloquées — a été SUPPRIMÉE le 2026-12-05 à la demande du
   joueur : les lieux s'ouvrent au toucher sur la carte, et les
   pièces via le hub de la Maison du joueur.) */
function refreshBuildingStates() {
  const moulin = BUILDINGS.find(b => b.id === "moulin");
  if (moulin) moulin.nom = axisUnlocked("electrik") ? "Le Moulin" : "Chantier du moulin";
  const maison = BUILDINGS.find(b => b.id === "maisonJoueur");
  if (maison) maison.nom = "Maison du joueur"; // le hub remplace le mode chantier du bâtiment (ajustement du joueur, 2026-12-02)
}
/* Bouton « Pokédex » des écrans de lieu (amendement du joueur,
   2026-12-01) : chaque lieu À AXE ouvre directement le Pokédex de
   son axe (pas le sélecteur). Table propre, indépendante de
   LIEU_META.axis (qui pilote la carte de pointage embarquée) : La
   place → Sol et Le moulin → Électrik y figurent — il n'existe pas
   d'écran de lieu « place » aujourd'hui (la place est la zone de la
   Pointeuse, exclue), l'entrée est prête le jour où il existera.
   Maison Commune, Boutique, Pointeuse : pas d'axe, pas de bouton.
   La mention « à débloquer » suit axisUnlocked (données seules). */
const LIEU_POKEDEX_AXIS = { dojo: "combat", jardins: "plante", source: "eau", bibliotheque: "psy", place: "sol", moulin: "electrik", atelier: "sol", chambre: "spectre", salon: "normal", cuisine: "feu" };
let currentLieu = null;
const movedPanels = []; // { el, parent, next } à restaurer en quittant l'écran de lieu
function movePanelInto(el, slot) {
  if (!el || !slot || el.parentElement === slot) return;
  movedPanels.push({ el, parent: el.parentElement, next: el.nextSibling });
  slot.appendChild(el);
}
function restoreLieuPanels() {
  while (movedPanels.length) {
    const m = movedPanels.pop();
    if (m.next && m.next.parentElement === m.parent) m.parent.insertBefore(m.el, m.next);
    else m.parent.appendChild(m.el);
  }
  // la boutique retrouve son état d'onglet (masquée si un autre onglet est actif)
  const bp = $("#vpanel-boutique");
  if (bp) { const active = document.querySelector(".vtab.active"); bp.classList.toggle("hidden", !active || active.dataset.vtab !== "boutique"); }
}
function lieuNom(id) {
  if (id === "pointeuse") return "La Pointeuse";
  if (id === "moulin") return axisUnlocked("electrik") ? "Le Moulin" : "Chantier du moulin";
  if (id === "maisonJoueur") return "Maison du joueur";
  const room = MAISON_ROOMS.find(r => r.id === id);
  if (room) return room.nom;
  const b = BUILDINGS.find(x => x.id === id);
  return b ? b.nom : id;
}
function lieuPresenceHTML(id) {
  const axisOf = { dojo: "combat", jardins: "plante", source: "eau", bibliotheque: "psy" };
  const ax = lieuMetaFor(id).axis || axisOf[id];
  let items = [];
  if (id === "pointeuse") items = [{ name: "Okuba", sub: "le gardien", img: OKUBA_WALKER_SPRITE }];
  else if (ax) items = MJ.residents.filter(r => r.axis === ax && residentStatus(r.id) === "resident")
    .map(r => ({ name: r.name, sub: residentSkills(r).join(" · "), img: villageSprite(r.dex) }));
  else {
    const b = BUILDINGS.find(x => x.id === id);
    if (b) items = walkers.filter(w => w.x >= b.x - 1 && w.x <= b.x + b.w + 1 && w.y >= b.y - 1 && w.y <= b.y + b.h + 1)
      .map(w => { const r = residentById(w.id); return r ? { name: r.name, sub: "de passage", img: villageSprite(r.dex) } : null; }).filter(Boolean);
  }
  if (!items.length) return `<p class="lieu-empty">Personne en ce moment — les habitants se baladent dans le village.</p>`;
  return `<div class="lieu-presence">${items.map(i => `<span class="lieu-pres-chip"><img src="${i.img}" alt=""> ${i.name}${i.sub ? ` <small>${i.sub}</small>` : ""}</span>`).join("")}</div>`;
}
/* ═══ CARTE JAUGE D'ARRIVÉE « CHEMIN » (2026-12-02, Variante 3
   validée par le joueur) ═══
   En haut de chaque lieu À AXE (Moulin compris quand l'axe
   Électrik est débloqué), à la place de l'ancienne ligne texte :
   piste à points façon chemin remplie de la couleur de l'axe,
   marqueur Poké Ball sur la frontière du remplissage, % au bout
   (repli à gauche quand le marqueur arrive au bout), message
   d'état dans une fenêtre de dialogue DS selon l'avancement, et
   zone « destination » à droite : anneau discret, empreintes de
   pas (25–49 %), ou silhouette possible (≥ 80 % : tirage 1/2
   DÉTERMINISTE par date de jeu + axe — hash FNV-1a, stable dans
   la journée ; espèce = teaser MJ `arrivalTeaser` de
   game_state.data s'il existe, sinon ombre générique neutre,
   jamais une vraie espèce au hasard). Lecture seule : la jauge
   vient de P.gauges + seuil MJ.gauges, comme avant. */
const GAUGE_AXIS_COLORS = {
  combat: ["#F2A18E", "#D95D43", "#A83A24"], plante: ["#9BD67E", "#58B368", "#35794A"],
  eau: ["#93C4F2", "#4A90D9", "#2C5F9E"], psy: ["#C9AEE8", "#9378C2", "#7A5FA3"],
  electrik: ["#F7DC6F", "#E8B93E", "#B8860B"], spectre: ["#A99BD6", "#6C5B9E", "#4A3D73"],
  sol: ["#DDBB8A", "#C08552", "#8A5A30"], feu: ["#F7B267", "#F07B3F", "#C24E1E"],
  normal: ["#D8D2C0", "#A8A090", "#7A7462"]
};
function gaugeMessage(pct) {
  if (pct < 25) return "Aucun Pokémon en vue…";
  if (pct < 50) return "Présence de Pokémon détectée…";
  return "Pokémon en route…";
}
function gaugeDestHTML(axis, pct) {
  if (pct >= 25 && pct < 50) return `<span class="gauge-paws" aria-hidden="true">
      <span class="gauge-paw gauge-paw-a"><i class="pad"></i><i class="t1"></i><i class="t2"></i><i class="t3"></i></span>
      <span class="gauge-paw gauge-paw-b"><i class="pad"></i><i class="t1"></i><i class="t2"></i><i class="t3"></i></span>
    </span>`;
  if (pct >= 80 && costumeHash("jauge-silhouette:" + todayStr() + ":" + axis) % 2 === 0) {
    const teaser = MJ && MJ.arrivalTeaser && MJ.arrivalTeaser[axis];
    const img = teaser
      ? `<img class="gauge-silhouette" src="${SPR}/${teaser}.png" alt="" aria-hidden="true">`
      : `<svg class="gauge-silhouette" viewBox="0 0 52 52" aria-hidden="true"><path d="M26 5c3 0 5 2 6 4 6 1 11 6 11 13 0 3-1 6-3 8 2 2 3 4 3 7 0 6-8 10-17 10S9 43 9 37c0-3 1-5 3-7-2-2-3-5-3-8 0-7 5-12 11-13 1-2 3-4 6-4z" fill="rgba(30,32,44,.88)"/></svg>`;
    return `${img}<span class="gauge-spark s1" aria-hidden="true">✨</span><span class="gauge-spark s2" aria-hidden="true">✨</span>`;
  }
  return `<span class="gauge-dest-ring"></span>`;
}
function lieuGaugeCardHTML(axis) {
  const g = (MJ.gauges && MJ.gauges[axis]) || { seuil: 0, label: axis };
  const pts = (P.gauges && P.gauges[axis]) || 0;
  const seuil = g.seuil || 0;
  const pct = seuil ? Math.min(100, Math.round(pts / seuil * 100)) : 0;
  const reste = Math.max(0, seuil - pts);
  const cols = GAUGE_AXIS_COLORS[axis] || GAUGE_AXIS_COLORS.normal;
  const sub = pts >= seuil && seuil > 0
    ? `Jauge pleine — <strong>un Pokémon arrive !</strong>`
    : `Jauge ${g.label} : <strong>${pts} / ${seuil}</strong> — plus que ${reste} point${reste > 1 ? "s" : ""} avant la prochaine arrivée.`;
  return `<div class="gauge-card" data-axis="${axis}">
    <div class="gauge-etat-box"><p class="gauge-etat-title">${gaugeMessage(pct)}</p><span class="gauge-etat-arrow" aria-hidden="true"></span></div>
    <div class="gauge-bar-row">
      <div class="gauge-bar-path">
        <div class="gauge-fill" style="width:${pct}%;background:radial-gradient(circle at 8px 50%, rgba(255,255,255,.25) 2.2px, transparent 3.2px) 0 0/26px 100%,linear-gradient(180deg,${cols[0]},${cols[1]} 60%,${cols[2]})"></div>
        <span class="gauge-path-rest" style="left:calc(${pct}% + 10px)"></span>
        <span class="gauge-path-ball" style="left:${pct}%"></span>
        <span class="gauge-pct${pct >= 85 ? " gauge-pct-left" : ""}">${pct}&nbsp;%</span>
      </div>
      <div class="gauge-dest">${gaugeDestHTML(axis, pct)}</div>
    </div>
    <p class="gauge-sub">${sub}</p>
  </div>`;
}
function lieuGaugeAxis(id, meta) {
  if (meta && meta.axis) return meta.axis;
  if (id === "moulin" && MJ && MJ.gauges && MJ.gauges.electrik) return "electrik"; // Moulin : la carte n'apparaît que l'axe débloqué
  return null;
}
/* ── PIÈCE DES RÉSIDENTS (demande du joueur, validée sur maquettes
   le 2026-12-04 — « Ouh c'est très très bien ») ────────────────
   En bas de chaque écran de lieu À AXE, une fenêtre-diorama montre
   la pièce du lieu — son intérieur illustré, recadré au niveau du
   sol — où les résidents DE CET AXE se promènent. Peuplement 100 %
   piloté par les données : fiches `axis` + statut « resident » de
   MJ.residents — un départ quitte la pièce, une arrivée y entre,
   sans aucun code à toucher. RECENSEMENT PERMANENT (joueur,
   2026-12-04 au soir) : la pièce affiche TOUS les résidents de
   l'axe, même ceux partis en mission — contrairement à
   l'overworld, dont les marcheurs ne montrent que les présents.
   Les 9
   lieux d'axe sont branchés DÈS MAINTENANT (les 4 de départ, le
   Moulin et les 4 pièces de la maison) : le jour où un axe se
   débloque (jauge posée dans MJ.gauges), son écran de lieu rend
   sa pièce immédiatement, marcheurs, grille et bulles compris.
   GRILLE DE SOL (exigence ferme du joueur, 2026-12-04) : chaque
   lieu a sa zone de sol marchable PLACE_FLOOR, CALÉE SUR
   L'ILLUSTRATION de son intérieur (assets/interieurs/<lieu>.webp,
   2240×1120, affichée en cover dans la bande) — cibles tirées dans
   la zone ET positions bornées durement à chaque pas : les pieds
   d'un marcheur ne peuvent JAMAIS sortir du sol réel de l'image
   (ni mur, ni meuble, ni eau, ni décor vertical). x = centre du
   marcheur en % de la largeur de la bande ; y = ligne des PIEDS
   en % de la hauteur de la bande ; bg = le background-position qui
   amène le sol de l'illustration dans la bande. */
const PLACE_FLOOR = {
  dojo:         { bg: "50% 84%", xMin: 4,  xMax: 96, yMin: 58, yMax: 70 }, // plateau de tatamis : devant les équipements du fond, derrière la fosse centrale creusée au premier plan
  jardins:      { bg: "50% 88%", xMin: 33, xMax: 58, yMin: 66, yMax: 96 }, // allée pavée centrale de la serre, de la fontaine aux bacs — établi à gauche, plantations à droite
  source:       { bg: "50% 94%", xMin: 4,  xMax: 96, yMin: 87, yMax: 97 }, // plancher de bois au premier plan, devant le bord de pierres du bassin (jamais dans l'eau)
  bibliotheque: { bg: "50% 90%", xMin: 4,  xMax: 96, yMin: 79, yMax: 96 }, // parquet au premier plan, devant tables, fauteuils et piles de livres
  moulin:       { bg: "50% 92%", xMin: 4,  xMax: 96, yMin: 85, yMax: 97 }, // plancher clair au premier plan, devant les établis et la machine centrale
  chambre:      { bg: "50% 92%", xMin: 4,  xMax: 96, yMin: 85, yMax: 97 }, // tapis et parquet au premier plan, devant le lit
  atelier:      { bg: "50% 94%", xMin: 4,  xMax: 96, yMin: 87, yMax: 97 }, // dalles au premier plan, devant les établis et la caisse à outils
  salon:        { bg: "50% 92%", xMin: 4,  xMax: 96, yMin: 85, yMax: 97 }, // grand tapis au premier plan, devant la table basse et les canapés
  cuisine:      { bg: "50% 94%", xMin: 3,  xMax: 58, yMin: 87, yMax: 97 }  // dalles côté meubles et four, à gauche de la table de préparation qui occupe le premier plan droit
};
const ROOM_STRIP_H = 124;   // px CSS — la hauteur validée des maquettes (~15 % de l'écran)
const ROOM_SPRITE_K = 0.62; // taille des planches HGSS dans la pièce (drawH du village, relevé d'un cran comme les maquettes)
const ROOM_BUBBLE_EXT = 190; // px de couche virtuelle au-dessus de la bande : la bulle y vit sans être rognée par le clip du diorama
let roomAnim = null;        // { strip, cfg, walkers, raf, lastTs, reduced, layer } — une seule pièce animée à la fois
let roomBubbleTimer = null, roomBubbleBusy = false;

function stopRoomAnim() {
  if (roomAnim) { cancelAnimationFrame(roomAnim.raf); roomAnim = null; }
  clearTimeout(roomBubbleTimer); roomBubbleBusy = false;
}
/* Résidents de la pièce d'un axe — RECENSEMENT PERMANENT (demande
   du joueur, 2026-12-04 au soir) : TOUTES les fiches « resident »
   de l'axe, y compris les Pokémon partis en mission — la pièce
   dit d'un coup d'œil combien de Pokémon compte chaque axe. On ne
   passe donc PAS par residentStatus() — qui rend « mission » dès
   qu'un résident figure dans l'équipe d'une mission en cours — :
   seul un « parti » est exclu. (Le village garde sa logique
   propre : initWalkers n'y affiche que les résidents présents.) */
function roomResidents(axis) {
  return (MJ.residents || []).filter(r => r.axis === axis && r.status === "resident");
}
function attachRoomSheet(rw) {
  if (!hgssSheets || !hgssSheets[rw.dex]) { if (rw.sheet) { rw.sheet = null; renderRoomSprite(rw); } return; }
  // La taille se recalcule ICI, depuis le drawH de l'index : au
  // montage, l'index n'est pas toujours déjà chargé (base de repli),
  // et un marcheur ne doit pas garder une taille de repli une fois
  // sa planche connue.
  rw.base = Math.round((hgssSheets[rw.dex].drawH || 120) * ROOM_SPRITE_K);
  if (rw.sheet && rw.sheet.dex === rw.dex) { renderRoomSprite(rw); return; }
  rw.sheet = { dex: rw.dex };
  renderRoomSprite(rw);
}
/* Contenu du sprite d'un marcheur de pièce : planche HGSS si elle
   existe (même repli qu'au village), sinon le sprite statique
   Émeraude — jamais d'erreur, jamais de requête vers un fichier
   absent (la disponibilité vient de l'index, comme au village). */
function renderRoomSprite(rw) {
  const spr = rw.spr;
  spr.style.width = rw.base + "px";
  spr.style.height = rw.base + "px";
  if (rw.sheet) {
    spr.style.backgroundImage = `url("${HGSS_DIR}${rw.dex}.png")`;
    if (rw.imgEl) { rw.imgEl.remove(); rw.imgEl = null; }
  } else {
    spr.style.backgroundImage = "none";
    if (!rw.imgEl) {
      const im = document.createElement("img");
      im.className = "room-walker-img"; im.alt = ""; im.draggable = false;
      spr.appendChild(im); rw.imgEl = im;
    }
    rw.imgEl.src = villageSprite(rw.dex);
    rw.imgEl.style.height = Math.round(rw.base * 0.8) + "px";
  }
  rw.frameKey = ""; // force la repeinture complète au prochain pas
}
/* Pose un marcheur : position (pieds), profondeur (échelle douce :
   plus bas dans la bande de sol = un peu plus grand, comme une
   perspective), frame HGSS du moment (mêmes règles qu'au village,
   via hgssFrameFor). Les data-feet-* exposent les pieds pour les
   tests de non-dépassement du sol. */
function paintRoomWalker(rw, cfg) {
  const t = (rw.y - cfg.yMin) / Math.max(1, cfg.yMax - cfg.yMin); // 0 = fond de la pièce, 1 = devant
  const scale = 0.86 + 0.16 * t;
  rw.el.style.left = rw.x + "%";
  rw.el.style.top = rw.y + "%";
  rw.el.style.zIndex = String(10 + Math.round(t * 10));
  rw.el.dataset.feetX = rw.x.toFixed(2);
  rw.el.dataset.feetY = rw.y.toFixed(2);
  rw.shadow.style.width = Math.round(rw.base * 0.6 * scale) + "px";
  let pos = null, flip = false;
  if (rw.sheet) { const f = hgssFrameFor(rw); pos = `${f.col * 100}% ${(f.row * 100 / 3).toFixed(3)}%`; flip = f.flip; }
  const key = (pos || "img") + "|" + flip + "|" + scale.toFixed(3);
  if (key === rw.frameKey) return;
  rw.frameKey = key;
  if (pos) rw.spr.style.backgroundPosition = pos;
  rw.spr.style.transform = `translateX(-50%) scale(${flip ? -scale : scale}, ${scale})`;
}
function makeRoomWalker(r, cfg, i, n) {
  const el = document.createElement("button");
  el.type = "button"; el.className = "room-walker"; el.dataset.rid = r.id;
  el.setAttribute("aria-label", r.name);
  const shadow = document.createElement("span"); shadow.className = "room-walker-shadow";
  const spr = document.createElement("span"); spr.className = "room-walker-sprite";
  el.append(shadow, spr);
  const drawH = (hgssSheets && hgssSheets[r.dex] && hgssSheets[r.dex].drawH) || 120;
  const rw = {
    id: r.id, dex: r.dex, name: r.name, el, spr, shadow, imgEl: null, sheet: null, frameKey: "",
    base: Math.round(drawH * ROOM_SPRITE_K),
    x: cfg.xMin + (n === 1 ? 0.5 : (i + 0.5) / n) * (cfg.xMax - cfg.xMin),
    y: cfg.yMin + (n === 1 ? 0.6 : 0.1 + ((i * 37) % 10) / 10 * 0.8) * (cfg.yMax - cfg.yMin),
    tx: 0, ty: 0, wait: 300 + i * 500, dir: i % 2 ? "gauche" : "droite", moving: false, phase: 0
  };
  rw.tx = rw.x; rw.ty = rw.y;
  attachRoomSheet(rw); renderRoomSprite(rw);
  el.addEventListener("click", () => onRoomWalkerClick(rw));
  return rw;
}
/* Balade bornée : cibles tirées DANS la grille, déplacement doux,
   et clamp dur à chaque pas — un pied ne sort jamais de la zone,
   par construction. Direction et phase déduites du déplacement
   réel, exactement comme les marcheurs du village. */
function stepRoom(ts) {
  const A = roomAnim; if (!A) return;
  if (!A.strip.isConnected || $("#screen-lieu").classList.contains("hidden")) { stopRoomAnim(); return; }
  const dt = Math.min(50, ts - (A.lastTs || ts)); A.lastTs = ts;
  const cfg = A.cfg, W = A.strip.clientWidth || 360, H = ROOM_STRIP_H;
  for (const rw of A.walkers) {
    if (rw.wait > 0) { rw.wait -= dt; rw.moving = false; }
    else {
      const dxPx = (rw.tx - rw.x) * W / 100, dyPx = (rw.ty - rw.y) * H / 100;
      const dist = Math.hypot(dxPx, dyPx);
      if (dist < 1.5) { // arrivé : pause, puis nouvelle cible dans la grille
        rw.moving = false;
        rw.wait = 1400 + Math.random() * 3400;
        rw.tx = cfg.xMin + Math.random() * (cfg.xMax - cfg.xMin);
        rw.ty = cfg.yMin + Math.random() * (cfg.yMax - cfg.yMin);
      } else {
        const step = Math.min(34 * dt / 1000, dist); // ~34 px/s : une balade tranquille
        const sx = dxPx / dist * step, sy = dyPx / dist * step;
        rw.x += sx * 100 / W; rw.y += sy * 100 / H;
        rw.x = Math.min(cfg.xMax, Math.max(cfg.xMin, rw.x)); // BORNES DURES de la grille de sol
        rw.y = Math.min(cfg.yMax, Math.max(cfg.yMin, rw.y));
        rw.moving = true;
        rw.phase = (rw.phase || 0) + step / 30;
        if (Math.abs(sx) >= Math.abs(sy)) rw.dir = sx > 0 ? "droite" : "gauche";
        else rw.dir = sy > 0 ? "bas" : "haut";
      }
    }
    paintRoomWalker(rw, cfg);
  }
  A.raf = requestAnimationFrame(stepRoom);
}
/* Clic sur un marcheur de la pièce : LA bulle de relation de
   l'overworld — même fonction (relationPhraseFor, déterministe
   par jour + Pokémon + cible), même boîte DS, même séquence
   (bulle 5 s qui s'efface seule ; la fiche s'ouvre uniquement via
   la petite icône « fiche » de la bulle — refonte du 2026-12-20,
   voir onWalkerClick). La réplique est donc strictement la
   même au village et dans la pièce, toute la journée. La bulle
   vit dans une couche qui déborde au-dessus de la bande (le clip
   du diorama ne peut pas la rogner) et passe par fitVillageBubble,
   la protection anti-rognage du village. */
function onRoomWalkerClick(rw) {
  if (roomBubbleBusy) return;
  const info = filPhraseFor(rw.id) || relationPhraseFor(rw.id); // même priorité au fil ouvert que dans le village (2027-01-02)
  const A = roomAnim;
  const b = A && A.layer ? A.layer.querySelector(".room-bubble") : null;
  if (!info || !b) { openFiche(rw.id); return; }
  roomBubbleBusy = true;
  b.querySelector(".okuba-bubble-name").textContent = rw.name;
  b.querySelector("p").textContent = info.text;
  const rbtn = b.querySelector(".bubble-fiche-btn");
  b.dataset.rid = rw.id; // pour le retour à la couleur normale par removeEvoBadge (2026-12-22)
  paintFicheBtnEvo(rbtn, rw.id); // pastille rouge si ce résident a un badge « ! » actif (2026-12-22)
  if (rbtn) rbtn.onclick = e => { e.stopPropagation(); e.preventDefault(); clearTimeout(roomBubbleTimer); b.classList.add("hidden"); roomBubbleBusy = false; openFiche(rw.id); };
  const layerH = ROOM_STRIP_H + ROOM_BUBBLE_EXT;
  const t = (rw.y - A.cfg.yMin) / Math.max(1, A.cfg.yMax - A.cfg.yMin);
  const sizePx = rw.base * (0.86 + 0.16 * t) * 0.82; // hauteur visible du sprite (le frame HGSS a des marges)
  const feetPx = rw.y / 100 * ROOM_STRIP_H;
  b.style.left = rw.x + "%";
  b.style.top = ((ROOM_BUBBLE_EXT + feetPx - sizePx - 8) / layerH * 100) + "%";
  b.classList.remove("hidden");
  fitVillageBubble(b, ((ROOM_BUBBLE_EXT + feetPx + 12) / layerH * 100)); // jamais rognée : bascule sous le sprite si la place manque au-dessus
  clearTimeout(roomBubbleTimer);
  roomBubbleTimer = setTimeout(() => { b.classList.add("hidden"); roomBubbleBusy = false; }, 5000);
}
/* Monte la pièce en dernier élément de l'écran de lieu (juste
   au-dessus du « Retour au village » statique). Conditions, toutes
   pilotées par les données : lieu d'axe connu (LIEU_POKEDEX_AXIS),
   grille calibrée, axe DÉBLOQUÉ (jauge présente) et écran non
   verrouillé. Aucun résident de l'axe → la pièce s'affiche vide,
   en silence. */
function mountRoomStrip(lieuId, roomLocked) {
  const axis = LIEU_POKEDEX_AXIS[lieuId];
  const cfg = PLACE_FLOOR[lieuId];
  if (!axis || !cfg || roomLocked || !axisUnlocked(axis)) return;
  const body = $("#lieu-body"); if (!body) return;
  const strip = document.createElement("div");
  strip.className = "room-strip"; strip.id = "room-strip";
  const clip = document.createElement("div"); clip.className = "room-strip-clip";
  const bg = document.createElement("div"); bg.className = "room-strip-bg";
  bg.style.backgroundImage = `url("assets/interieurs/${lieuId}.webp")`;
  bg.style.backgroundPosition = cfg.bg;
  const shade = document.createElement("div"); shade.className = "room-strip-shade";
  clip.append(bg, shade);
  strip.appendChild(clip);
  const residents = roomResidents(axis);
  const walkers = residents.map((r, i) => {
    const rw = makeRoomWalker(r, cfg, i, residents.length);
    clip.appendChild(rw.el);
    paintRoomWalker(rw, cfg);
    return rw;
  });
  const layer = document.createElement("div"); layer.className = "room-bubble-layer";
  layer.innerHTML = `<div class="okuba-bubble relation-bubble room-bubble hidden" role="status"><span class="okuba-bubble-name"></span><p></p><button type="button" class="bubble-fiche-btn" aria-label="Voir la fiche du Pokémon"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M12 12a5 5 0 1 0-5-5 5 5 0 0 0 5 5zm0 2c-3.9 0-8 2-8 5v1h16v-1c0-3-4.1-5-8-5z"/></svg></button></div>`;
  strip.appendChild(layer);
  body.appendChild(strip);
  const reduced = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  roomAnim = { strip, cfg, walkers, raf: 0, lastTs: 0, reduced, layer };
  if (!reduced) roomAnim.raf = requestAnimationFrame(stepRoom); // reduced-motion : les marcheurs restent posés dans la pièce, debout
  getHgssSheets().then(() => { // planches arrivées après le montage : les marcheurs les adoptent
    if (roomAnim && roomAnim.strip === strip) roomAnim.walkers.forEach(rw => { attachRoomSheet(rw); paintRoomWalker(rw, cfg); });
  });
}

function openLieu(id) {
  marquerLieuVu(id); // FLÈCHE D'ATTENTION (2026-12-05) : ouvrir un lieu le marque « vu » côté client (localStorage, aucune écriture en base)
  restoreLieuPanels();
  stopRoomAnim();
  const meta = lieuMetaFor(id);
  const nom = lieuNom(id);
  const roomLocked = !!(meta.piece && !axisUnlocked(meta.axis)); // pièce dont l'axe n'est pas encore débloqué : écran d'état verrouillé, ni jauge ni panneau
  currentLieu = id;
  let action = "", actionTitle = ""; // ancien titre générique des lieux retiré (demande du joueur, 2026-12-03) : chaque branche qui veut un titre pose le sien (ex. pièce verrouillée)
  if (id === "pointeuse") {
    const n = (P.dayLog || []).filter(e => e.date === todayStr()).length;
    action = `<div class="lieu-action-card">
      <p>${n ? `Aujourd'hui, Okuba a déjà tamponné <strong>${n} pointage(s)</strong>.` : "Aucun pointage pour l'instant aujourd'hui — la pointeuse attend son premier tampon."}</p>
      <button class="action-btn" id="lieu-go-saisies">Pointer à la Pointeuse</button>
    </div>`;
  } else if (id === "maisonCommune") {
    actionTitle = "Le tableau des missions";
    action = `<div class="lieu-slot" id="lieu-missions-slot"></div>`;
  } else if (id === "boutique") {
    actionTitle = SHOP_NAME;
    action = `<div class="lieu-slot" id="lieu-boutique-slot"></div>`;
  } else if (id === "maisonJoueur") {
    /* HUB DE LA MAISON (changement de direction du joueur,
       2026-12-02 ; ajustement du même jour : le hub est ouvert DÈS
       MAINTENANT, avant tout déblocage — il remplace le mode
       chantier du bâtiment) : menu de choix de pièce — gros boutons
       illustrés en ZIGZAG (droite, gauche, droite, gauche),
       illustrations définitives du joueur (assets/maison/), nom +
       sous-titre + médaillon de type rendus en HTML par-dessus.
       Une pièce dont l'axe est verrouillé s'affiche grisée
       « 🔒 Pièce à aménager » mais RESTE TOUCHABLE : elle ouvre son
       écran d'état verrouillé (voir la branche roomLocked plus bas). */
    actionTitle = "Les pièces de la maison";
    action = `<div class="pieces-zigzag">${MAISON_ROOMS.map((r, i) => {
      const on = axisUnlocked(r.axis);
      const side = i % 2 === 0 ? "droite" : "gauche";
      return `<button type="button" class="piece-btn ${side} piece-${r.axis}${on ? "" : " piece-locked"}" data-room="${r.id}">
        <span class="piece-cadre">
          <img class="piece-illu" src="assets/maison/${r.id}.jpg" alt="">
          <span class="piece-voile"></span>
          <span class="piece-etiquette">
            <span class="piece-nom">${on ? r.nom : "🔒 Pièce à aménager"}</span>
            <span class="piece-desc">${r.desc}${on ? "" : " · à débloquer"}</span>
          </span>
        </span>
        <span class="piece-medaillon"><span class="piece-cercle"><svg class="type-icon" aria-hidden="true"><use href="#type-${r.axis}"/></svg></span><span class="piece-type-nom">${r.axisLabel}</span></span>
      </button>`;
    }).join("")}</div>
    <div class="lieu-action-card"><p>Ta maison grandit pièce par pièce : chaque pièce débloquée a son pointage et son Pokédex. Les pièces verrouillées s'ouvriront avec les Grands Chantiers du tableau des missions — touche une pièce pour voir ce qui la débloquera.</p></div>`;
  } else if (roomLocked) {
    /* ÉCRAN D'ÉTAT « PIÈCE VERROUILLÉE » (ajustement du joueur,
       2026-12-02) : nom de la pièce, son axe, et ce qui la
       débloquera — son Grand Chantier, signalé s'il est déjà au
       tableau des missions. Ni jauge active (voir le garde
       roomLocked sur l'insertion de la carte « Chemin »), ni
       panneau de pointage. Le bouton Pokédex reste présent sous
       l'écran, avec sa mention « à débloquer », comme pour les
       autres lieux verrouillés. */
    actionTitle = "Pièce à aménager";
    const room = MAISON_ROOMS.find(r => r.id === id);
    const auTableau = !!(room && Array.isArray(MJ.missions) && MJ.missions.some(m => m && m.id === room.chantierId));
    if (ouvertureImminentePour(id)) {
      // OUVERTURE IMMINENTE (2026-12-15) : le Grand Chantier de cette
      // pièce est terminé et sa récompense récupérée — panneau
      // d'attente d'Okuba, sans aucun spoiler sur l'habitant à venir.
      actionTitle = "Ouverture imminente";
      action = ouvertureImminenteHTML();
    } else {
    action = `<div class="lieu-action-card">
      <p>🔒 <strong>${room ? room.nom : nom}</strong> n'est pas encore aménagée. C'est la pièce de l'axe <strong>${room ? room.axisLabel : meta.axis}</strong> : son pointage et ses habitants arriveront avec elle.</p>
      <p>Elle s'ouvrira à la fin de son Grand Chantier — <strong>« ${room ? room.chantierTitre : ""} »</strong> — une mission du tableau de la Maison Commune. Sa durée, son équipe et ses compétences requises sont affichées sur la carte du chantier (elles dépendent du nombre d'axes déjà débloqués et des habitants présents).</p>
      ${auTableau
        ? `<p>📋 <strong>Bonne nouvelle : ce Grand Chantier est actuellement au tableau des missions !</strong></p>`
        : `<p>Ce Grand Chantier apparaîtra au tableau quand tu choisiras l'aspect de vie correspondant via le bouton « Améliorer ma qualité de vie » du tableau des missions — c'est toi qui décides de l'ordre des déblocages.</p>`}
      <button class="action-btn" id="lieu-go-missions">Voir le tableau des missions</button>
    </div>`;
    }
  } else if (meta.axis) {
    // La jauge de l'axe vit désormais dans la CARTE « CHEMIN » en
    // haut de l'écran (lieuGaugeCardHTML, insérée plus bas) — la
    // carte d'action ne garde que le texte de pointage sur place.
    // Encart d'explication du pointage sur place RETIRÉ
    // (demande du joueur, 2026-12-03) : seul le visuel (titre +
    // boîte) disparaît. Le PANNEAU DE POINTAGE DIRECT reste en
    // place, inchangé : #lieu-axis-slot est rempli plus bas par
    // renderLieuAxisPanel — pointer depuis un lieu fonctionne
    // exactement comme avant.
    action = meta.noPanel
      ? `<div class="lieu-action-card">
      <p>Ici, <strong>rien à pointer</strong> : le MJ juge tes repas <strong>fait maison</strong> à la clôture de la journée, à partir des repas déjà pointés (photos, tickets, discussions). Repas maison simple = 2 points, élaboré = 3, session cuisine = 5 — restaurant, konbini et livraison ne rapportent rien, sans punition.</p>
    </div>`
      : `<div class="lieu-slot" id="lieu-axis-slot"></div>`;
  } else {
    // OUVERTURE IMMINENTE (2026-12-15) : chantier terminé et
    // récompense récupérée, ouverture pas encore faite par le
    // guetteur → panneau d'attente d'Okuba (zéro spoiler).
    if (ouvertureImminentePour(id)) {
      action = ouvertureImminenteHTML();
    } else {
    action = `<div class="lieu-action-card"><p>🔨 Ce lieu est <strong>en chantier</strong>. Il s'ouvrira à la fin de son Grand Chantier — choisis l'aspect « Marcher davantage » via le bouton « Améliorer ma qualité de vie » du tableau des missions de la Maison Commune pour le lancer.</p>
    ${id === "moulin" ? `<button class="action-btn" id="lieu-go-missions">Voir le tableau des missions</button>` : ""}</div>`;
    }
  }
  // Sprite décoratif du lieu (planche Okuba) ; aux Jardins, l'arrosage
  // (06) et le râteau d'automne (22) alternent selon le jour du mois.
  const decoFile = id === "jardins" ? (Number(todayStr().slice(8, 10)) % 2 ? "okuba-06.png" : "okuba-22.png") : meta.deco; // jour du mois de la DATE DE JEU (Tokyo, lot C1)
  // Bannière du lieu : intérieur illustré si le lieu en a un (écart
  // n°1) ; pièce VERROUILLÉE (écart n°4, volet B) : l'illustration de
  // la pièce du hub (assets/maison/<id>.jpg) DÉSATURÉE, cadenas + nom
  // en surimpression — plus de cadre .lieu-hero vide replié (qui
  // formait aussi la fine barre vide bordée sous le bouton retour) ;
  // sinon l'illustration historique, ou rien (noHero).
  const heroSrc = roomLocked ? `assets/maison/${id}.jpg`
    : LIEU_INTERIEURS.has(id) ? `assets/interieurs/${id}.webp`
    : meta.noHero ? null : `assets/lieux/${id}.png`;
  $("#lieu-body").innerHTML = `
    <div class="lieu-hero${roomLocked ? " lieu-hero-locked" : ""}" style="--lieu-accent:${meta.accent}">
      ${heroSrc ? `<img class="lieu-hero-img" src="${heroSrc}" alt="Illustration : ${nom}" onerror="this.style.display='none'">` : ""}
      <div class="lieu-hero-text"><span class="lieu-kicker">${roomLocked ? "🔒 Pièce à aménager" : "Lieu du village"}</span><h2>${roomLocked ? `🔒 ${nom}` : nom}</h2><p>${meta.tagline}</p></div>
    </div>
    ${decoFile ? `<img class="okuba-deco" src="assets/okuba/${decoFile}" alt="" aria-hidden="true">` : ""}
    <h3 class="lieu-h3" style="--lieu-accent:${meta.accent}">Habitants présents</h3>
    ${lieuPresenceHTML(id)}
    ${actionTitle ? `<h3 class="lieu-h3" style="--lieu-accent:${meta.accent}">${actionTitle}</h3>` : ""}
    ${action}`;
  const gaugeAxis = lieuGaugeAxis(id, meta);
  if (gaugeAxis && !roomLocked) $("#lieu-body").insertAdjacentHTML("afterbegin", lieuGaugeCardHTML(gaugeAxis)); // CARTE JAUGE « CHEMIN » tout en haut du lieu à axe (jamais pour une pièce verrouillée)
  if (id === "bibliotheque") {
    /* ══ BIBLIOTHÈQUE ÉPURÉE (2026-12-02, simulation validée par le
       joueur) ══ Les anciennes sections Examen / Résultats /
       Révision libre / carte Classeur DISPARAISSENT de l'écran :
       une GRILLE DE GROS BOUTONS ILLUSTRÉS les remplace — bouton
       violet DIVISÉ Examen | Révision (chaque moitié = sa zone
       tactile, arts recadrés de la tuile du lieu), Album bleu (art
       du classeur), Trophées doré pleine largeur (écran autonome).
       L'examen vit dans sa modale (#exam-overlay, #exam-slot rendu
       par renderExam), la révision choisit son mode dans sa modale
       (#revmodes-overlay) puis lance le flux habituel, les Trophées
       ont leur écran (#screen-trophees) et le Classeur ne garde que
       compteurs + cartes. La carte de l'axe (jauge TEXTE) reste
       telle quelle au-dessus — la jauge visuelle viendra plus tard,
       pour tous les lieux à la fois. Le pointage reste tout en bas. */
    examFoldOpen = false; examHistOpen = false; // ouverture de la modale : les résultats clos repartent REPLIÉS (défaut)
    const gwrap = document.createElement("div");
    gwrap.innerHTML = `<div class="biblio-grid">
      <div class="biblio-split" role="group" aria-label="Examen et Révision">
        <button type="button" class="biblio-half biblio-half-exam" id="biblio-exam-half">
          <span class="biblio-half-art" style="background-image:url('assets/biblio/examen.png')" aria-hidden="true"></span>
          <span class="biblio-half-label">Examen <span class="biblio-half-chev" aria-hidden="true">›</span></span>
        </button>
        <button type="button" class="biblio-half biblio-half-rev" id="biblio-rev-half">
          <span class="biblio-half-art" style="background-image:url('assets/biblio/revision.png')" aria-hidden="true"></span>
          <span class="biblio-half-label">Révision <span class="biblio-half-chev" aria-hidden="true">›</span></span>
        </button>
      </div>
      <button type="button" class="biblio-big biblio-album" id="biblio-album-btn">
        <span class="biblio-big-art" style="background-image:url('assets/nav/nav-classeur.png')" aria-hidden="true"></span>
        <span class="biblio-big-label">Album</span>
        <span class="biblio-chev" aria-hidden="true">›</span>
      </button>
      <button type="button" class="biblio-big biblio-troph" id="biblio-troph-btn">
        <span class="biblio-troph-art" style="background-image:url('assets/biblio/trophees.png')" aria-hidden="true"></span>
        <span class="biblio-big-label">Trophées</span>
        <span class="biblio-chev" aria-hidden="true">›</span>
      </button>
    </div>`;
    $("#lieu-body").appendChild(gwrap);
    gwrap.querySelector("#biblio-exam-half").addEventListener("click", openExamModal);
    gwrap.querySelector("#biblio-rev-half").addEventListener("click", openRevModes);
    gwrap.querySelector("#biblio-album-btn").addEventListener("click", () => showScreen("collection"));
    gwrap.querySelector("#biblio-troph-btn").addEventListener("click", () => showScreen("trophees"));
  }
  if (id === "maisonCommune") { movePanelInto($("#missions-list"), $("#lieu-missions-slot")); renderMissions(); }
  if (id === "boutique") { const p = $("#vpanel-boutique"); movePanelInto(p, $("#lieu-boutique-slot")); p.classList.remove("hidden"); renderShop(); setShopView(shopViewWanted); shopViewWanted = "hub"; }
  if (meta.axis && meta.cards && !roomLocked) {
    /* Pointage SUR PLACE (demande du joueur, 2026-12-02) : la carte
       de pointage de l'axe est DÉPLACÉE depuis l'écran des saisies
       dans l'écran du lieu — composant UNIQUE partagé (mêmes nœuds,
       mêmes écouteurs, mêmes logInput, mêmes stamps/verrous dans
       l'état) : pointer ici ou à la Pointeuse produit exactement le
       même état, et le verrou posé d'un côté se voit de l'autre.
       Restaurée à sa place exacte par restoreLieuPanels en quittant
       le lieu. Les rendus sont relancés pour refléter l'état du jour
       (plaques de verrou, journal des repas, score provisoire, prix
       de la salle — tous ciblés par id, donc valables ici). */
    const slot = $("#lieu-axis-slot");
    meta.cards.forEach(sel => movePanelInto($(sel), slot));
    renderSaisieLocks(); renderMealJournal(); renderProvisional();
  }
  const gs = $("#lieu-go-saisies"); if (gs) gs.addEventListener("click", () => showScreen("saisies"));
  const gm = $("#lieu-go-missions"); if (gm) gm.addEventListener("click", () => openLieu("maisonCommune"));
  /* ORDRE DANS LES LIEUX (règle du joueur, 2026-12-06 — REMPLACE
     le « pointages tout en bas » du 2026-12-02) : d'abord les
     cartes de POINTAGE du lieu, ensuite le bouton Pokédex de
     l'axe, puis le reste (pièce des résidents, retour maison…).
     Le joueur pointe d'abord et ne fait défiler qu'après. Le
     conteneur des cartes déplacées (#lieu-axis-slot) est donc
     ramené en fin de zone d'action AVANT l'ajout du bouton
     Pokédex ci-dessous — appendChild déplace le nœud, les cartes
     qu'il contient (déjà déplacées par movePanelInto) le suivent.
     La Pointeuse (hub) n'a pas de slot : elle ne change pas. Ce
     gabarit est commun à tous les lieux à axe (actuels et
     futurs) : l'ordre s'y applique partout d'un seul endroit. */
  const axisSlot = $("#lieu-axis-slot");
  if (axisSlot) $("#lieu-body").appendChild(axisSlot);
  /* Gros bouton Pokédex de l'axe (amendement du joueur, 2026-12-01 ;
     passé SOUS les cartes de pointage par la règle du 2026-12-06
     ci-dessus) : visuel d'appareil Pokédex rouge, pleine largeur,
     avant la pièce des résidents et le « Retour au village » du
     bas d'écran. Il ouvre DIRECTEMENT la grille de l'axe du lieu
     (le retour depuis la grille ramène au sélecteur, comportement
     standard). Présent même si l'axe est verrouillé (grille
     consultable), avec la mention « à débloquer ». */
  const dexAxis = LIEU_POKEDEX_AXIS[id];
  if (dexAxis) {
    const a = POKEDEX_AXES.find(x => x.id === dexAxis);
    if (a) {
      const wrap = document.createElement("div");
      wrap.innerHTML = `<button class="pokedex-device-btn" id="lieu-pokedex-btn" type="button">
        <span class="pdx-lens" aria-hidden="true"></span>
        <span class="pdx-text"><strong>Pokédex ${a.label}</strong><small>Pokémon de type ${a.typeLabel}${axisUnlocked(dexAxis) ? "" : " · à débloquer"}</small></span>
        <span class="pdx-chevron" aria-hidden="true">›</span>
      </button>`;
      $("#lieu-body").appendChild(wrap);
      if (id === "bibliotheque") wrap.querySelector("#lieu-pokedex-btn").classList.add("biblio-dex-green"); // BIBLIOTHÈQUE ÉPURÉE : Pokédex VERT façon maquette validée (Bibliothèque seulement)
      wrap.querySelector("#lieu-pokedex-btn").addEventListener("click", () => { showScreen("pokedex"); openPokedexAxis(dexAxis); });
    }
  }
  /* Hub de la maison : tous les boutons de pièces ouvrent leur
     écran — l'écran de la pièce si elle est débloquée, son écran
     d'état verrouillé sinon (branche roomLocked d'openLieu). */
  $$("#lieu-body .piece-btn[data-room]").forEach(b => b.addEventListener("click", () => openLieu(b.dataset.room)));
  /* Pièces : un retour direct au hub de la maison, en plus du
     « Retour au village » de l'écran de lieu. */
  if (meta.piece) {
    const wrap = document.createElement("div");
    wrap.innerHTML = `<button class="back-btn bottom-back" id="lieu-back-maison" type="button">← Retour à la maison</button>`;
    $("#lieu-body").appendChild(wrap);
    wrap.querySelector("#lieu-back-maison").addEventListener("click", () => openLieu("maisonJoueur"));
  }
  showScreen("lieu");
  mountRoomStrip(id, roomLocked); // PIÈCE DES RÉSIDENTS : dernier élément de l'écran, juste au-dessus du « Retour au village » (no-op hors lieu d'axe débloqué)
  if (id === "dojo") { // PETITE LIGNE DISCRÈTE « mode protéines » (2026-12-06) : tout en bas de l'écran du Dojo, après la pièce des résidents — dernier élément de #lieu-body, juste au-dessus du bouton « Retour au village » du bas d'écran.
    const wrap = document.createElement("div");
    wrap.innerHTML = dojoProteinesLineHTML();
    $("#lieu-body").appendChild(wrap.firstElementChild);
    bindDojoProteinesLine();
  }
  renderLieuSwipeNav();   // NAVIGATION PAR SWIPE : bande voisins + points (masquée hors file, Pointeuse comprise)
  preloadLieuNeighbors(id); // intérieurs des lieux voisins préchargés : glissement instantané
  applyLieuSlide();       // transition de glissement si l'arrivée vient d'un swipe ou de la bande
}
/* ═══ NAVIGATION PAR SWIPE ENTRE LIEUX (décision du joueur,
   2026-12-05) ═══
   Sur l'écran de lieu, un glissement franchement horizontal (ou un
   toucher sur les noms de la bande) passe au lieu précédent /
   suivant SANS repasser par le village. La file est STABLE et
   PILOTÉE PAR LES DONNÉES : les lieux sans axe (Maison Commune,
   Le Bazar) ouvrent la file, puis les lieux à axe dans l'ordre
   canonique des axes — un lieu à axe n'entre dans la file QUE si
   son axe est débloqué (axisUnlocked : jauge présente) —, puis le
   hub de la maison, puis les pièces débloquées dans l'ordre
   canonique de leurs axes. Aucun code à changer aux futurs
   déblocages. PAS DE BOUCLE : aux extrémités, le côté manquant est
   simplement absent de la bande.
   La POINTEUSE est EXCLUE de la file (correction du joueur,
   2026-12-05) : ni bande, ni réaction au swipe sur son écran.
   Toute navigation passe par openLieu(...) : l'intégration
   History API (bouton retour Android) reste exactement celle des
   autres changements de lieu. */
const LIEU_SWIPE_SANS_AXE = ["maisonCommune", "boutique"];
const LIEU_SWIPE_AXES = [["dojo", "combat"], ["jardins", "plante"], ["source", "eau"], ["bibliotheque", "psy"], ["moulin", "electrik"]];
const LIEU_SWIPE_PIECES = [["chambre", "spectre"], ["atelier", "sol"], ["salon", "normal"], ["cuisine", "feu"]];
function lieuSwipeQueue() {
  const q = [...LIEU_SWIPE_SANS_AXE];
  for (const [id, ax] of LIEU_SWIPE_AXES) if (axisUnlocked(ax)) q.push(id);
  q.push("maisonJoueur");
  for (const [id, ax] of LIEU_SWIPE_PIECES) if (axisUnlocked(ax)) q.push(id);
  return q;
}
let lieuSlideDir = null; // "next" | "prev" : posé par le swipe ou la bande, consommé par openLieu (applyLieuSlide)
/* Garde-fou Bibliothèque : pendant un examen (examRun non terminé)
   ou un quiz (session quizUI ouverte), le swipe est BLOQUÉ — aucun
   changement de lieu, aucune réponse perdue. Même détection que
   eventFragileOpen pour l'examen ; le quiz vit tant que quizUI
   n'est pas refermé (closeQuiz le remet à null). */
function lieuSwipeBlocked() {
  if (currentLieu !== "bibliotheque") return false;
  if (typeof examRun !== "undefined" && examRun && !examRun.done) return true;
  if (typeof quizUI !== "undefined" && quizUI) return true;
  return false;
}
function lieuSwipeGo(dir) {
  const q = lieuSwipeQueue();
  const i = q.indexOf(currentLieu);
  if (i < 0) return false;                  // lieu hors file (Pointeuse) : rien
  if (lieuSwipeBlocked()) return false;     // session d'examen / de quiz en cours
  const j = dir === "next" ? i + 1 : i - 1;
  if (j < 0 || j >= q.length) return false; // extrémité : pas de boucle
  lieuSlideDir = dir;
  openLieu(q[j]);
  return true;
}
/* Bande en haut de l'écran de lieu (sous le « Retour au village »,
   au-dessus du contenu) : nom du lieu précédent à gauche, nom du
   suivant à droite — tous deux touchables, même navigation que le
   swipe — et rangée de points de progression (un par lieu de la
   file, le lieu courant en Poké Ball). Hors file (Pointeuse) ou
   file trop courte : bande masquée. */
function renderLieuSwipeNav() {
  const nav = $("#lieu-swipe-nav"); if (!nav) return;
  const q = lieuSwipeQueue();
  const i = q.indexOf(currentLieu);
  if (i < 0 || q.length < 2) { nav.classList.add("hidden"); nav.innerHTML = ""; return; }
  const prev = i > 0 ? q[i - 1] : null;
  const next = i < q.length - 1 ? q[i + 1] : null;
  nav.innerHTML = `
    ${prev ? `<button type="button" class="lieu-swipe-side lieu-swipe-prev" data-swipe-dir="prev">← ${lieuNom(prev)}</button>` : `<span class="lieu-swipe-side lieu-swipe-void" aria-hidden="true"></span>`}
    <span class="lieu-swipe-dots" aria-hidden="true">${q.map((id, k) => `<span class="lieu-swipe-dot${k === i ? " current" : ""}"></span>`).join("")}</span>
    ${next ? `<button type="button" class="lieu-swipe-side lieu-swipe-next" data-swipe-dir="next">${lieuNom(next)} →</button>` : `<span class="lieu-swipe-side lieu-swipe-void" aria-hidden="true"></span>`}`;
  nav.classList.remove("hidden");
  nav.querySelectorAll("[data-swipe-dir]").forEach(b => b.addEventListener("click", () => lieuSwipeGo(b.dataset.swipeDir)));
}
/* Préchargement des intérieurs des lieux voisins de la file : le
   glissement vers eux n'attend aucun chargement d'image. */
function preloadLieuNeighbors(id) {
  const q = lieuSwipeQueue();
  const i = q.indexOf(id);
  if (i < 0) return;
  [q[i - 1], q[i + 1]].forEach(nid => {
    if (nid && LIEU_INTERIEURS.has(nid)) { const im = new Image(); im.src = `assets/interieurs/${nid}.webp`; }
  });
}
/* Transition de glissement courte sur #lieu-body, seulement quand
   l'arrivée vient du swipe ou de la bande (lieuSlideDir posé).
   prefers-reduced-motion : aucune animation (voir styles.css). */
function applyLieuSlide() {
  if (!lieuSlideDir) return;
  const dir = lieuSlideDir; lieuSlideDir = null;
  const b = $("#lieu-body"); if (!b) return;
  b.classList.remove("lieu-slide-next", "lieu-slide-prev");
  void b.offsetWidth; // relance l'animation si la classe était déjà posée
  b.classList.add(dir === "next" ? "lieu-slide-next" : "lieu-slide-prev");
}
/* Le geste : écouteurs sur l'écran de lieu UNIQUEMENT. Seuil de
   décision 12 px (l'intention doit être nettement horizontale :
   |dx| > 1,4 × |dy|), déclenchement à 60 px. Le défilement vertical
   n'est JAMAIS intercepté : preventDefault seulement une fois
   l'intention horizontale établie, et un geste qui devient vertical
   abandonne le suivi. Les champs de saisie ne déclenchent jamais
   un swipe. Les touchers simples (boutons, marcheurs des pièces)
   restent intacts : sans déplacement ≥ 60 px, rien ne se passe. */
(() => {
  const scr = $("#screen-lieu"); if (!scr) return;
  let sx = 0, sy = 0, track = false, horiz = false;
  scr.addEventListener("touchstart", e => {
    track = false; horiz = false;
    if (e.touches.length !== 1) return;
    const t = e.target;
    if (t && t.closest && t.closest("input, textarea, select")) return; // un champ : jamais de swipe
    const p = e.touches[0]; sx = p.clientX; sy = p.clientY; track = true;
  }, { passive: true });
  scr.addEventListener("touchmove", e => {
    if (!track) return;
    const p = e.touches[0];
    const dx = p.clientX - sx, dy = p.clientY - sy;
    if (!horiz) {
      if (Math.abs(dx) >= 12 && Math.abs(dx) > Math.abs(dy) * 1.4) horiz = true;
      else if (Math.abs(dy) >= 12) { track = false; return; } // geste vertical : suivi abandonné, le scroll reste libre
    }
    if (horiz) e.preventDefault(); // intention horizontale établie : on fige le scroll le temps du geste
  }, { passive: false });
  scr.addEventListener("touchend", e => {
    if (!track) return;
    track = false;
    const p = e.changedTouches[0];
    const dx = p.clientX - sx, dy = p.clientY - sy;
    if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy)) lieuSwipeGo(dx < 0 ? "next" : "prev");
  });
  scr.addEventListener("touchcancel", () => { track = false; horiz = false; });
})();
/* ── Puce Okuba de l'écran des saisies (POINTEUSE DIRECTE,
   2026-12-02) ───────────────────────────────────────────────────
   L'écran de lieu de la Pointeuse n'étant plus atteignable, l'accès
   à Okuba « depuis la Pointeuse » vit désormais en en-tête de
   l'écran des saisies : une puce à son effigie, au MÊME comportement
   que le toucher d'Okuba sur la carte du village — quiz s'il est
   prêt (badge « ! » rouge sur la puce), sinon sa phrase du jour,
   servie dans une bulle locale à l'écran des saisies (la bulle du
   village est ancrée au canvas, inutilisable ici ; la source des
   phrases et le tirage du jour sont les mêmes : ensureOkubaDay /
   nextOkubaLine). Okuba reste par ailleurs touchable sur la carte. */
function renderSaisiesOkubaChip() {
  const badge = $("#saisies-okuba-badge");
  if (badge) badge.classList.toggle("hidden", !(typeof quizReady === "function" && quizReady()));
}
let saisiesOkubaTimer = null;
async function showSaisiesOkubaLine() {
  await ensureOkubaDay();
  const text = nextOkubaLine();
  const b = $("#saisies-okuba-bubble");
  if (!b) return;
  if (!text) { toast("Okuba hoche la tête, l'air fatigué."); return; }
  $("#saisies-okuba-text").textContent = text;
  b.classList.remove("hidden");
  clearTimeout(saisiesOkubaTimer);
  saisiesOkubaTimer = setTimeout(() => b.classList.add("hidden"), 5200);
}
$("#saisies-okuba-chip").addEventListener("click", () => { if (quizReady()) openQuiz(); else showSaisiesOkubaLine(); });
/* Contrôle segmenté du MODE PAUSE (écran des saisies, volet C
   n°12) : chaque bouton pose SON état (« Village actif » coupe la
   pause, « Village en pause » l'active) ; journalise l'input
   mode_pause et rafraîchit bandeau + libellés via setPauseMode. */
const btnPauseActif = $("#btn-pause-actif"); if (btnPauseActif) btnPauseActif.addEventListener("click", () => setPauseMode(false));
const btnPausePause = $("#btn-pause-pause"); if (btnPausePause) btnPausePause.addEventListener("click", () => setPauseMode(true));
/* DEMANDE DE CHANGEMENT AU MJ (décision du joueur, 2026-12-06) :
   le bouton journalise le texte libre du joueur en input
   `demande_mj` { text, gameDate } (logInput ajoute l'horodatage) ;
   le guetteur le traite à son prochain passage et corrige le jeu
   en fonction — retrait ou correction d'un repas, rattrapage d'un
   pointage oublié… (voir regles-pointages-mj.md, section
   « Demandes de changement du joueur »). Aucune logique métier
   ici : ni débit, ni jauge, ni stamp. La confirmation est
   sessionnelle, affichée dans la carte ; le champ est vidé. */
const btnDemandeMj = $("#btn-demande-mj");
if (btnDemandeMj) btnDemandeMj.addEventListener("click", () => {
  const ta = $("#demande-mj-text");
  const text = ((ta && ta.value) || "").trim();
  if (!text) { if (ta) ta.focus(); return; }
  logInput("demande_mj", { text, at: new Date().toISOString(), gameDate: todayStr() });
  ta.value = "";
  const st = $("#demande-mj-status");
  if (st) {
    st.innerHTML = `<strong>✓ Demande envoyée au MJ.</strong><br>« ${bcEsc(text)} »<br>Elle sera traitée à son prochain passage.`;
    st.classList.remove("hidden");
  }
});
/* PESÉE LIBRE (demande du joueur, 2026-12-07) : encart replié par
   défaut de la Pointeuse. Le joueur entre son poids → écriture
   directe dans P.weightLog ({ d: todayStr(), kg } ; une entrée
   par date — celle du jour est remplacée si on se repèse, ce que
   la fusion par date de mergeDailyEntries impose de toute façon)
   + input `pesee` pour la trace du MJ. Aucun point, aucune
   jauge : le guetteur ne fait que LIRE weightLog (paliers et
   visites surprise, bilan du lundi, seuil de protéines). */
function lastWeightEntry() {
  const log = Array.isArray(P.weightLog) ? P.weightLog : [];
  let best = null;
  for (const e of log) if (e && e.d && typeof e.kg === "number" && (!best || e.d > best.d)) best = e;
  return best;
}
function renderPeseeCard() {
  const el = $("#pesee-last");
  if (!el) return;
  const last = lastWeightEntry();
  if (!last) { el.textContent = "Aucune pesée enregistrée"; return; }
  const [, m, d] = last.d.split("-").map(Number);
  el.textContent = `Dernière : ${fmtKg(last.kg)} kg (${d === 1 ? "1er" : d} ${MOIS_FR[m - 1]})`;
}
const peseeToggle = $("#pesee-toggle");
if (peseeToggle) peseeToggle.addEventListener("click", () => {
  const body = $("#pesee-body");
  if (!body) return;
  const nowHidden = body.classList.toggle("hidden");
  peseeToggle.setAttribute("aria-expanded", nowHidden ? "false" : "true");
  if (!nowHidden) { const inp = $("#pesee-input"); if (inp) inp.focus(); }
});
const btnPesee = $("#btn-pesee");
if (btnPesee) btnPesee.addEventListener("click", () => {
  const inp = $("#pesee-input");
  const raw = ((inp && inp.value) || "").replace(",", ".").trim();
  const kg = Math.round(parseFloat(raw) * 10) / 10;
  const st = $("#pesee-status");
  if (!isFinite(kg) || kg < 30 || kg > 300) {
    if (st) { st.textContent = "Entre un poids entre 30 et 300 kg."; st.classList.remove("hidden"); }
    if (inp) inp.focus();
    return;
  }
  const d = todayStr();
  if (!Array.isArray(P.weightLog)) P.weightLog = [];
  const ix = P.weightLog.findIndex(e => e && e.d === d);
  if (ix >= 0) P.weightLog[ix] = { d, kg }; else P.weightLog.push({ d, kg });
  P.weightLog.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  logInput("pesee", { kg, d, at: new Date().toISOString(), gameDate: d });
  save();
  if (inp) inp.value = "";
  renderPeseeCard();
  if (st) { st.innerHTML = `<strong>✓ Pesée enregistrée : ${fmtKg(kg)} kg.</strong>`; st.classList.remove("hidden"); }
  toast(`⚖️ Pesée enregistrée : ${fmtKg(kg)} kg`);
});

/* ── RAPPEL DU SOIR — notifications push à 23h30 (demande du
   joueur, 2026-12-07 ; trois versions) ─────────────────────────
   Un service worker MINIMAL (sw.js, push seulement, aucun
   cache) reçoit les notifications. L'activation se fait ici,
   à la Pointeuse, par le joueur : permission du téléphone,
   abonnement push, et l'abonnement est rangé dans SON état
   (P.pushSubs, un par appareil) — l'envoi de 23h30 le lit
   dans player_state et ne notifie que si des pointages du
   soir manquent (boisson, repas du soir) et que le village
   n'est pas en pause. Aucun abonnement sans ce geste. */
function pushReminderSupported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window
    && !!(window.APP_CONFIG && window.APP_CONFIG.VAPID_PUBLIC_KEY);
}
function urlBase64ToUint8Array(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}
async function registerPushSW() {
  if (!pushReminderSupported()) return null;
  try { return await navigator.serviceWorker.register("sw.js"); } catch (e) { return null; }
}
async function currentPushSubscription() {
  if (!pushReminderSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.ready;
    return await reg.pushManager.getSubscription();
  } catch (e) { return null; }
}
async function renderRappelCard() {
  const card = $("#card-rappel"), st = $("#rappel-state"), btn = $("#btn-rappel");
  if (!card || !st || !btn) return;
  if (!Array.isArray(P.pushSubs)) P.pushSubs = [];
  if (!pushReminderSupported()) {
    st.textContent = "Non disponible sur cet appareil"; st.classList.add("off");
    btn.disabled = true; btn.textContent = "Indisponible ici";
    return;
  }
  if (Notification.permission === "denied") {
    st.textContent = "Notifications refusées"; st.classList.add("off");
    btn.disabled = true; btn.textContent = "À réactiver dans les réglages du téléphone";
    return;
  }
  const sub = await currentPushSubscription();
  const active = !!(sub && P.pushSubs.some(s => s && s.endpoint === sub.endpoint));
  st.textContent = active ? "Activé sur cet appareil" : "Non activé";
  st.classList.toggle("off", !active);
  btn.disabled = false;
  btn.textContent = active ? "Désactiver le rappel" : "Activer le rappel";
  btn.classList.toggle("off", active);
}
async function toggleRappel() {
  const btn = $("#btn-rappel");
  if (!pushReminderSupported()) return;
  if (!Array.isArray(P.pushSubs)) P.pushSubs = [];
  const existing = await currentPushSubscription();
  if (existing && P.pushSubs.some(s => s && s.endpoint === existing.endpoint)) {
    // Désactivation : on se désabonne et on retire l'appareil de l'état.
    try { await existing.unsubscribe(); } catch (e) {}
    P.pushSubs = P.pushSubs.filter(s => s && s.endpoint !== existing.endpoint);
    save();
    renderRappelCard();
    toast("🔔 Rappel du soir désactivé sur cet appareil");
    return;
  }
  // Activation : permission, abonnement, rangement dans l'état.
  if (btn) { btn.disabled = true; btn.textContent = "Activation…"; }
  try {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { toast("Les notifications n'ont pas été autorisées — le rappel ne peut pas s'activer."); renderRappelCard(); return; }
    const reg = (await registerPushSW()) || (await navigator.serviceWorker.ready);
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(window.APP_CONFIG.VAPID_PUBLIC_KEY)
    });
    const json = sub.toJSON();
    P.pushSubs = P.pushSubs.filter(s => s && s.endpoint !== json.endpoint);
    P.pushSubs.push({ endpoint: json.endpoint, keys: json.keys, ua: navigator.userAgent || "", updatedAt: new Date().toISOString() });
    save();
    toast("🔔 Rappel du soir activé : à 23h30, seulement si des pointages manquent");
  } catch (e) {
    toast("L'activation a échoué sur cet appareil — réessaie depuis l'appli installée.");
  }
  renderRappelCard();
}
const btnRappel = $("#btn-rappel");
if (btnRappel) btnRappel.addEventListener("click", toggleRappel);
$$(".lieu-back").forEach(b => b.addEventListener("click", () => showScreen("village")));
document.addEventListener("DOMContentLoaded", () => {
  const cv = $("#village-canvas");
  // toucher (pointerdown) : surlignage bref de la zone du bâtiment
  cv.addEventListener("pointerdown", e => {
    if (walkerAt(e.clientX, e.clientY) || okubaAt(e.clientX, e.clientY) || standBilanAt(e.clientX, e.clientY)) return; // un personnage ou le stand : pas de zone dessous
    const { px, py } = canvasPoint(e.clientX, e.clientY);
    const z = zoneAt(px, py);
    if (z) zoneFlash = { rect: z.rect, until: performance.now() + 450 };
  });
  cv.addEventListener("click", e => {
    const w = walkerAt(e.clientX, e.clientY);
    if (w) { onWalkerClick(w); return; } // bulle de relation (3 s), puis la fiche — voir onWalkerClick
    if (okubaAt(e.clientX, e.clientY)) { if (quizReady()) openQuiz(); else showOkubaBubble(); return; } // quiz prêt → le quiz ; sinon, sa phrase du jour
    if (standBilanAt(e.clientX, e.clientY)) { const b = bilanStandEntry(); if (b) { playBilan(b.id); return; } } // le stand de l'Institut → le bilan qui attend
    const { px, py } = canvasPoint(e.clientX, e.clientY);
    const z = zoneAt(px, py);
    if (z) lieuAction(z.lieu);
  });
  cv.addEventListener("mousemove", e => {
    const { px, py } = canvasPoint(e.clientX, e.clientY);
    cv.style.cursor = (walkerAt(e.clientX, e.clientY) || okubaAt(e.clientX, e.clientY) || standBilanAt(e.clientX, e.clientY) || zoneAt(px, py)) ? "pointer" : "default";
  });
});

/* ── Onglets du village ───────────────────────────────────────── */
function switchVTab(name) {
  $$(".vtab").forEach(t => t.classList.toggle("active", t.dataset.vtab === name));
  ["registre", "boutique", "souvenirs"].forEach(n => $("#vpanel-" + n).classList.toggle("hidden", n !== name));
  if (name === "boutique") renderShop();
  if (name === "souvenirs") renderSouvenirs();
  if (name === "registre") renderVillagePanels();
}
// Boutons du village (composition finale du 2026-12-05) : les
// boutons data-goto ouvrent leur écran de premier niveau
// (Pokédex, Galerie, Classeur) ; le bouton Archives (data-vtab)
// bascule son panneau sur place. Le Bazar n'a plus de bouton :
// il s'ouvre par la carte (bâtiment) ou la pastille Potins.
$$(".vtab").forEach(t => t.addEventListener("click", () => {
  if (t.dataset.goto) showScreen(t.dataset.goto);
  else switchVTab(t.dataset.vtab);
}));
// Accès au Registre depuis l'écran Pokédex (2026-12-05) : le
// Registre n'a plus de bouton au village, sa vue d'ensemble
// (fiches, partis, caractères) s'ouvre par ce bouton dédié.
const bpr = $("#btn-pokedex-registre");
if (bpr) bpr.addEventListener("click", () => { showScreen("village"); switchVTab("registre"); });
/* ═══════════════ JALONS DE VIE : CHECKLIST DES FICHES (2026-12-01) ═══════════════
   Règles adoptées par le joueur : chaque habitant avance vers deux
   jalons (Jalon 1 — Maîtrise, Jalon 2 — Apogée), affichés EN CHIFFRES
   sur sa fiche, jamais en formule vague.
   STRUCTURE RÉELLE DES FICHES (constatée en base le 2026-12-01) :
   les résidents (tables `residents` / state.json) ne portent QUE
   { id, dex, name, species, axis, skill, skillLevel, status,
   arrivedNote } — AUCUN champ de parcours, AUCUNE date d'arrivée.
   L'affichage est donc DÉFENSIF et le MJ doit écrire, dans la fiche :
   - `parcours: { missions: n, apartes: n }` (compteurs tenus par le
     guetteur : missions accomplies avec le Pokémon dans l'équipe,
     apartés vécus) — absent = 0 ;
   - `arrivedAt: 'YYYY-MM-DD'` (date de jeu de l'arrivée) — absent =
     repli sur la date de création de l'état joueur (les 4 ambassadeurs
     sont arrivés à l'ouverture du village, comme l'état joueur) ;
   - `jalon1: true` / `jalon2: true` quand le jalon est franchi
     (lus aussi : jalon1At/jalon1Done, `jalon: n`, `jalons: [...]`).
   Le niveau de compétence AFFICHÉ dans la checklist est DÉRIVÉ des
   missions du parcours (niv. 1 < 2, niv. 2 à 2, niv. 3 à 5) — la
   ligne « Compétence » historique de la fiche (skillLevel publié)
   reste inchangée au-dessus.
   Jalon 1 : Missions /5 + Résidence /7 jours + condition d'espèce.
   Jalon 2 : Missions /13 (5+8) + Résidence /21 jours (7+14) + idem. */
const JALON_CONDITIONS = {
  machoc:    { j1: null,                                           j2: { type: "echange",       label: "Cérémonie du Partenaire" } },
  mystherbe: { j1: null,                                           j2: { type: "pierre",        label: "Pierre Plante ou Pierre Soleil" } },
  stari:     { j1: { type: "pierre", label: "Pierre Eau" },         j2: null },
  tarsal:    { j1: null,                                           j2: { type: "embranchement", label: "Choix à l'évolution finale" } },
  leveinard: { j1: { type: "bonheur", label: "Bonheur" },          j2: null },
  /* Complétée le 2026-12-22 : la table ne contenait que les 5
     résidents d'origine — les 12 autres tombaient sur le repli
     bloquant de jalonChecklistHTML et n'avaient JAMAIS de bouton
     d'évolution (voir le filet durable dans jalonChecklistHTML). */
  abra:      { j1: null,                                           j2: { type: "echange",       label: "Cérémonie du Partenaire" } },
  fantominus:{ j1: null,                                           j2: { type: "echange",       label: "Cérémonie du Partenaire" } },
  bulbizarre:{ j1: null,                                           j2: null },
  kicklee:   { j1: null,                                           j2: null },
  magicarpe: { j1: null,                                           j2: null },
  chetiflor: { j1: null,                                           j2: { type: "pierre",        label: "Pierre Plante" } },
  soporifik: { j1: null,                                           j2: null },
  ferosinge: { j1: null,                                           j2: null },
  tygnon:    { j1: null,                                           j2: null },
  ramoloss:  { j1: null,                                           j2: null },
  wattouat:  { j1: null,                                           j2: null },
  saquedeneu:{ j1: null,                                           j2: null },
  /* « spectrum » est l'id en base du résident Feuforêve (dex 200) —
     ne pas confondre avec l'espèce Spectrum (dex 93). */
  spectrum:  { j1: { type: "pierre", label: "Pierre Nuit" },        j2: null }
};
function parcoursOf(r) {
  const p = (r && r.parcours) || {};
  return { missions: Math.max(0, +p.missions || 0), apartes: Math.max(0, +p.apartes || 0), xp: Math.max(0, +p.xp || 0) };
}
/* POINTS D'EXPÉRIENCE (XP) — recalibrage validé par le joueur le
   2026-12-03 (remplace les « points de parcours ») : XP gagnée par
   CHAQUE membre de l'équipe à l'accomplissement d'une mission, selon
   sa durée (palier de durée inférieur ou égal) : 1 h = 1, 3 h = 2,
   5 h = 3, 12 h = 5, 24 h = 8 XP (4 h → 2, 6 h → 3). La quête
   d'évolution ne rapporte pas d'XP : sa récompense est la condition
   d'espèce elle-même. Seuils RELEVÉS (Méthode 3 du joueur, 2026-12-03
   20:41 — première évolution visée vers 10 jours de village, deuxième
   à 3-4 semaines) : compétence niv. 2 à 10 XP, niv. 3 à 50 XP (gagnés
   avec cette compétence en service) ; jalon Maîtrise = 50 XP ; jalon
   Apogée = +80 XP après la Maîtrise (130 XP au total). Un niveau déjà
   acquis ne redescend jamais (transition sans perte d'acquis). */
const missionXpForDuration = minutes => { const m = +minutes || 0; return m >= 1440 ? 8 : m >= 720 ? 5 : m >= 300 ? 3 : m >= 180 ? 2 : 1; };
const skillLevelFromMissions = n => (n >= 5 ? 3 : n >= 2 ? 2 : 1);
function residentArrivalGameDate(r) {
  const raw = r && (r.arrivedAt || r.arrivee || r.arrivalDate || r.dateArrivee);
  if (raw) {
    const s = String(raw);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const t = Date.parse(s);
    if (!Number.isNaN(t)) return gameDateOf(t);
  }
  if (P && P.createdAt) { const t = Date.parse(P.createdAt); if (!Number.isNaN(t)) return gameDateOf(t); }
  return null;
}
function residenceDays(r) {
  const a = residentArrivalGameDate(r);
  if (!a) return null;
  const d = Math.round((Date.parse(todayStr()) - Date.parse(a)) / 86400000);
  return Number.isFinite(d) && d >= 0 ? d : null;
}
const jalonDone = (r, n) => !!(r && (r["jalon" + n] === true || !!r["jalon" + n + "At"] || r["jalon" + n + "Done"] === true ||
  (typeof r.jalon === "number" && r.jalon >= n) || (Array.isArray(r.jalons) && r.jalons.length >= n)));
const questForResident = rid => (MJ.missions || []).find(m => m.evolutionQuest && m.questFor === rid) || null;
/* État des conditions du jalon courant d'un résident — SOURCE DE
   VÉRITÉ PARTAGÉE entre la boîte de jalon de la fiche
   (jalonChecklistHTML, qui en affiche le détail ligne par ligne)
   et evolutionButtonState (qui décide si le bouton d'évolution
   est actif, donc si le badge « ! » du village s'affiche).
   Toute modification des conditions se fait ICI, une seule fois :
   les deux consommateurs suivent automatiquement. */
function jalonConditionsState(r) {
  const parc = parcoursOf(r);
  const step2 = jalonDone(r, 1);
  const mTarget = step2 ? 13 : 5, rTarget = step2 ? 21 : 7;
  /* CONDITION DE COMPÉTENCE DES JALONS (décision du joueur,
     2026-12-22, précisée à 12h59) : aux DEUX jalons s'ajoute la
     condition de compétence « au moins UNE compétence au niveau
     3 » — pas forcément celle de naissance. C'est le SEUL
     changement de fond : la condition d'XP historique est
     CONSERVÉE telle quelle (jalon 1 : 50 XP ; jalon 2 : +80 XP
     gagnés après la Maîtrise, base parcours.xpJalon1 posée par
     le MJ) — ready exige skillOk ET xpOk (voir plus bas).
     ⚠ REMPLACÉ POUR LE JALON 2 le 2026-12-29 (décision du
     joueur) : l'Apogée exige désormais TOUTES les compétences
     au niveau 3 (naissance ET 2ᵉ) — voir le bloc skillOk plus
     bas. Le jalon 1 reste à « au moins une ».
     bestLvl = meilleur niveau entre :
     - la compétence de naissance, par la dérivation historique
       (XP 2026-12-03, seuils Méthode 3 : niveau par les seuils XP
       10/50 sur l'XP totale — avant le jalon 1, l'XP totale EST
       celle de la naissance — SANS jamais redescendre sous le
       niveau stocké skillLevel, acquis conservés ; sans champ xp
       (vieille fiche), repli sur l'ancien compteur de missions) ;
     - la 2e compétence, si elle existe : skill2Level tenu par le
       MJ depuis le 2026-12-22 (repli 1 quand skill2 existe). */
  const hasXp = !!(r && r.parcours && typeof r.parcours.xp === "number");
  const lvl = hasXp ? Math.max(parc.xp >= 50 ? 3 : parc.xp >= 10 ? 2 : 1, (r && r.skillLevel) || 1) : skillLevelFromMissions(parc.missions);
  const skill2Lvl = r && r.skill2 ? (r.skill2Level || 1) : 0;
  const bestLvl = Math.max(lvl, skill2Lvl);
  /* APOGÉE — TOUTES LES COMPÉTENCES NIV. 3 (décision du joueur,
     2026-12-29) : au jalon 2, la condition de compétence devient
     « compétence de naissance ET 2ᵉ compétence au niveau 3 ».
     Le jalon 1 garde la règle du 2026-12-22 (« au moins une »). */
  let skillOk, skillLine;
  if (step2) {
    skillOk = lvl >= 3 && skill2Lvl >= 3;
    skillLine = `Toutes les compétences niv. 3 — ${r.skill || "naissance"} : niv. ${lvl}/3 · ${r.skill2 || "2ᵉ"} : niv. ${skill2Lvl}/3`;
  } else {
    skillOk = bestLvl >= 3;
    skillLine = `Au moins une compétence : niv. ${bestLvl}/3`;
  }
  /* Condition d'XP : INCHANGÉE par la décision du 2026-12-22
     (l'ancien « mOk » des jalons, renommé xpOk pour coexister
     avec skillOk ; mOk reste exposé comme alias de xpOk). */
  let xpOk, xpLine;
  if (hasXp && !step2) { xpOk = parc.xp >= 50; xpLine = `Expérience : ${parc.xp}/50 XP`; }
  else if (hasXp && step2 && typeof (r.parcours || {}).xpJalon1 === "number") { const since = Math.max(0, parc.xp - r.parcours.xpJalon1); xpOk = since >= 80; xpLine = `Expérience depuis la Maîtrise : ${since}/80 XP`; }
  else if (hasXp) { xpOk = parc.missions >= mTarget; xpLine = `Expérience : ${parc.xp} XP`; }
  else { xpOk = parc.missions >= mTarget; xpLine = `Missions : ${parc.missions}/${mTarget}`; }
  const mOk = xpOk;
  const res = residenceDays(r);
  const rOk = res !== null && res >= rTarget;
  const table = JALON_CONDITIONS[r.id];
  const cond = table ? table["j" + (step2 ? 2 : 1)] : undefined;
  let condLine = "", condOk = true;
  if (cond === undefined) {
    /* FILET DURABLE (2026-12-22) : résident absent de JALON_CONDITIONS.
       Incident : la table ne contenait que les 5 résidents d'origine ;
       pour les 12 autres, cond valait undefined → condOk = false →
       ready = false → le bouton d'évolution ne s'affichait JAMAIS,
       même avec un paquet evolutionPrep prêt (Bulbizarre, Abra,
       Fantominus et Kicklee bloqués alors qu'ils étaient prêts).
       Un futur résident absent de la table ne doit plus jamais être
       bloqué silencieusement : s'il a une quête d'évolution, on
       applique la même logique que la branche pierre/échange
       ci-dessous ; sinon, aucune condition ne le retient. */
    const q = questForResident(r.id);
    const qst = q ? missionState(q).status : null;
    if (qst === "terminee") condLine = `<p class="jalon-line ok">✓ Condition d'espèce — quête accomplie</p>`;
    else if (qst === "encours") { condOk = false; condLine = `<p class="jalon-line">… Condition d'espèce — quête en cours</p>`; }
    else if (qst === "dispo") { condOk = false; condLine = `<p class="jalon-line">… Manque : condition d'espèce → quête au tableau des missions</p>`; }
    else condLine = `<p class="jalon-line ok">✓ Aucune condition</p>`;
  } else if (cond === null) {
    condLine = `<p class="jalon-line ok">✓ Aucune condition</p>`;
  } else if (cond.type === "bonheur") {
    condOk = parc.apartes >= 3;
    condLine = `<p class="jalon-line ${condOk ? "ok" : ""}">${condOk ? "✓" : "…"} Apartés : ${parc.apartes}/3</p>`;
  } else if (cond.type === "embranchement") {
    condLine = `<p class="jalon-line ok">✓ ${cond.label}</p>`; // le choix se fait au moment de l'évolution : il ne bloque pas le « prêt »
  } else { // pierre ou échange : la condition passe par la Quête d'évolution
    const q = questForResident(r.id);
    const qst = q ? missionState(q).status : null;
    if (qst === "terminee") condLine = `<p class="jalon-line ok">✓ ${cond.label} — quête accomplie</p>`;
    else if (qst === "encours") { condOk = false; condLine = `<p class="jalon-line">… ${cond.label} — quête en cours</p>`; }
    else if (qst === "dispo") { condOk = false; condLine = `<p class="jalon-line">… Manque : ${cond.label} → quête au tableau des missions</p>`; }
    else { condOk = false; condLine = `<p class="jalon-line">… Manque : ${cond.label}</p>`; }
  }
  const ready = skillOk && xpOk && rOk && condOk;
  return { parc, step2, lvl, bestLvl, skillLine, skillOk, xpLine, xpOk, mOk, res, rTarget, rOk, condLine, condOk, ready };
}
function jalonChecklistHTML(r) {
  /* CLARTÉ DES JALONS (2026-12-03, demande du joueur) : si le MJ a posé
     `jalonTexte` sur la fiche (texte en langage clair de ce que le
     PROCHAIN jalon apportera à CE Pokémon — évolution en <espèce> et/ou
     2e compétence / Expertise, « consécration » quand l'espèce ne
     change pas), il devient l'INTITULÉ de la boîte ; sinon, repli sur
     les intitulés génériques « Jalon 1 — Maîtrise » / « Jalon 2 — Apogée ». */
  const jalonTexte = (r && typeof r.jalonTexte === "string" && r.jalonTexte.trim()) ? r.jalonTexte.trim() : null;
  if (jalonDone(r, 2)) return `<div class="jalon-box">
    <p class="jalon-title">${icon("sun-stone")} ${jalonTexte || "Apogée atteinte"}</p>
    <p class="jalon-line ok">✓ Expertise acquise — ses deux jalons de vie sont accomplis.</p>
  </div>`;
  const { step2, skillLine, skillOk, xpLine, xpOk, res, rTarget, rOk, condLine, ready } = jalonConditionsState(r);
  /* BOUTON D'ÉVOLUTION (demande du joueur, 2026-12-08) : conditions
     toutes vertes + paquet de préparation MJ présent pour CE jalon
     → le bouton remplace la ligne « Prêt ! » : un toucher applique
     l'évolution tout de suite (applyEvolution). Conditions vertes
     sans paquet : le MJ prépare encore (personnalité, scène…) — la
     ligne l'annonce sans promettre de délai. */
  const prep = ready ? evolutionPrepFor(r, step2 ? 2 : 1) : null;
  let readyHTML = "";
  if (ready && prep) {
    readyHTML = `<button type="button" class="jalon-evolve-btn" data-evolve="${r.id}">${prep.consecration ? "✨ Célébrer sa consécration" : `✨ Faire évoluer en ${prep.newSpecies || "nouvelle forme"} !`}</button>`;
  } else if (ready) {
    readyHTML = `<p class="jalon-ready">✨ Prêt ! Okuba prépare la cérémonie… le bouton d'évolution apparaîtra ici dès que tout sera en place.</p>`;
  }
  return `<div class="jalon-box">
    <p class="jalon-title">${icon("clipboard")} ${jalonTexte || (step2 ? "Jalon 2 — Apogée" : "Jalon 1 — Maîtrise")}</p>
    <p class="jalon-line ${skillOk ? "ok" : ""}">${skillOk ? "✓" : "…"} ${skillLine}</p>
    <p class="jalon-line ${xpOk ? "ok" : ""}">${xpOk ? "✓" : "…"} ${xpLine}</p>
    <p class="jalon-line ${rOk ? "ok" : ""}">${rOk ? "✓" : "…"} Résidence : ${res === null ? "—" : res}/${rTarget} jours</p>
    ${condLine}
    ${readyHTML}
  </div>`;
}

/* RÈGLE DU JOUEUR (2026-12-22) : le badge « ! » au-dessus d'un
   résident dans le village ne s'affiche QUE lorsque tout est en
   place et qu'il ne reste qu'à appuyer sur le bouton de la fiche
   — évolution immédiatement déclenchable, AUCUNE condition en
   attente (pas de quête à faire, pas de pierre à obtenir). Le
   badge est donc aligné sur l'état du BOUTON, jamais sur la
   simple existence d'un paquet dans MJ.evolutionPrep : le MJ pose
   aussi des paquets « prêt SAUF condition » (quête d'évolution en
   cours), pour lesquels le bouton reste inactif — et le badge
   doit rester absent. Source de vérité unique : ce helper, qui
   reprend exactement les conditions de la boîte de jalon
   (jalonConditionsState + paquet valide via evolutionPrepFor),
   de sorte que badge et bouton ne peuvent plus diverger. */
function evolutionButtonState(r) {
  if (!r || jalonDone(r, 2)) return false;
  const s = jalonConditionsState(r);
  if (!s.ready) return false;
  return !!evolutionPrepFor(r, s.step2 ? 2 : 1);
}

/* ── ÉVOLUTION PAR BOUTON / AU RETOUR DE QUÊTE (demande du joueur,
   2026-12-08) ─────────────────────────────────────────────────────
   Le MJ prépare chaque évolution EN AMONT dans
   game_state.data.evolutionPrep (voir loadMJFromSupabase) : dès
   qu'un résident est prêt pour un jalon — ou prêt SAUF sa condition
   d'espèce, auquel cas sa quête d'évolution est publiée au même
   moment — le paquet complet attend : nouvelle espèce et dex, 2ᵉ
   compétence (jalon 1) ou Expertise (jalon 2), nouveau caractère
   public, texte du jalon suivant, scène d'évolution rédigée,
   baisses de relations pré-tirées (appliquées par le MJ après coup,
   via l'input « evolution_appliquee »). Les planches de marche des
   formes possibles sont branchées sur le site bien avant (parc
   HGSS Gén. 1–3 publié), donc tout s'affiche dès l'évolution.
   Déclenchement :
   - SANS quête : bouton sur la fiche (Registre et modale, via
     jalonChecklistHTML) dès que toutes les conditions sont vertes ;
   - AVEC quête : le Pokémon REVIENT DE QUÊTE ÉVOLUÉ — la
     récupération de la récompense de sa quête d'évolution applique
     l'évolution dans la foulée (voir markMissionClaimed) et la
     scène se joue ; le bouton de la fiche reste en filet si
     l'application automatique a échoué (le MJ rattrape aussi). */
function evolutionPrepFor(r, jalon) {
  if (!r || !MJ || !MJ.evolutionPrep) return null;
  const prep = MJ.evolutionPrep[r.id];
  if (!prep || typeof prep !== "object" || prep.jalon !== jalon) return null;
  if (!prep.consecration && !(prep.newDex >= 1 && prep.newSpecies)) return null;
  /* evoApartesBase OBLIGATOIRE pour une vraie évolution (correction du
     2026-12-08) : sans base numérique, le paquet est INCOMPLET — le
     nouveau caractère se révélerait dès l'évolution au lieu de rester
     « Inconnu » jusqu'à 4 nouveaux apartés. Le bouton ne s'affiche
     pas et la fiche retombe sur « Okuba prépare la cérémonie… ». */
  if (!prep.consecration && typeof prep.evoApartesBase !== "number") return null;
  return prep;
}
let evolutionApplying = false;
async function applyEvolution(rid, opts = {}) {
  if (evolutionApplying) return false;
  const r = residentById(rid);
  if (!r) return false;
  const jalon = jalonDone(r, 1) ? 2 : 1;
  const prep = evolutionPrepFor(r, jalon);
  if (!prep) return false;
  /* Ancien dex capturé AVANT tout changement d'espèce (Pokédex
     permanent, règle du joueur du 2026-12-13 — voir plus bas). */
  const oldDex = r.dex;
  if (!SB_ON) { toast("📴 Évolution impossible hors ligne — réessaie une fois reconnecté."); return false; }
  evolutionApplying = true;
  try {
    // Fiche FRAÎCHE depuis la base (le _ord d'ordre d'affichage, absent
    // de l'état en mémoire, doit être préservé tel quel).
    const rows = await (await sbFetch(`residents?id=eq.${encodeURIComponent(rid)}&select=data`)).json();
    if (!rows.length || !rows[0].data) throw new Error("fiche introuvable");
    const d = Object.assign({}, rows[0].data);
    const parc = Object.assign({}, d.parcours || {});
    if (jalon === 1) { d.jalon1 = true; d.jalon1At = todayStr(); parc.xpJalon1 = parc.xp || 0; }
    if (jalon === 2) { d.jalon2 = true; d.jalon2At = todayStr(); }
    if (!prep.consecration) {
      d.dex = prep.newDex; d.species = prep.newSpecies; d.name = prep.newSpecies;
    }
    if (prep.skill2) d.skill2 = prep.skill2;
    if (prep.expertiseSkill) d.expertise = prep.expertiseSkill;
    if (typeof prep.caracterePublic === "string" && prep.caracterePublic) d.caracterePublic = prep.caracterePublic;
    /* Base de révélation recalculée EN DIRECT au moment de l'évolution
       (correction du 2026-12-08) : la valeur du paquet, posée à la
       préparation, peut être dépassée si des apartés ont été vécus
       entre-temps — c'est le compteur de l'instant même qui fait foi.
       Une consécration (sans changement d'espèce ni de personnalité)
       ne touche jamais la base. */
    if (!prep.consecration) {
      const baseLive = (typeof apartesVusPar === "function") ? apartesVusPar(rid) : NaN;
      if (Number.isFinite(baseLive)) d.evoApartesBase = baseLive;
      else if (typeof prep.evoApartesBase === "number") d.evoApartesBase = prep.evoApartesBase;
    }
    if (typeof prep.nextJalonTexte === "string" && prep.nextJalonTexte) d.jalonTexte = prep.nextJalonTexte;
    d.parcours = parc;
    await sbFetch(`residents?id=eq.${encodeURIComponent(rid)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ data: d })
    });
    // État en mémoire aligné sur la fiche écrite (sans _ord, comme
    // partout dans MJ.residents).
    const local = Object.assign({}, d); delete local._ord;
    const ix = MJ.residents.findIndex(x => x.id === rid);
    if (ix >= 0) MJ.residents[ix] = local; else MJ.residents.push(local);
    /* Badge « ! » retiré ICI, synchronement, dans la même mise à
       jour d'état que l'évolution elle-même et AVANT le dépôt/la
       lecture de la scène (exigence du joueur, 2026-12-22 : « la
       visualisation de la scène enlève dans la foulée et
       instantanément l'icône "!" »). Sans cet appel explicite, le
       retrait ne survenait qu'à la prochaine image de drawVillage
       — boucle arrêtée hors de l'écran village — et l'élément
       pouvait survivre dans le DOM pendant la scène. Voir
       removeEvoBadge (le chemin retour de quête passe par cette
       même fonction applyEvolution : il en bénéficie donc aussi). */
    removeEvoBadge(rid);
    /* Pokédex PERMANENT (règle du joueur, 2026-12-13) : une forme
       débloquée l'est pour toujours. On inscrit donc AUSSI l'ancienne
       forme (oldDex, capturé avant le changement d'espèce) : sinon,
       la fiche portant désormais le nouveau dex, l'ancienne forme
       sortirait des sources du Pokédex (dex des résidents actuels +
       pokedexSeen) et réapparaîtrait grisée. pokedexSeen est
       APPEND-ONLY : on n'y retire jamais rien. */
    if (!Array.isArray(P.pokedexSeen)) P.pokedexSeen = [];
    if (!prep.consecration && oldDex && !P.pokedexSeen.includes(oldDex)) P.pokedexSeen.push(oldDex);
    // Pokédex : la nouvelle forme est rencontrée dès l'évolution.
    if (!prep.consecration && prep.newDex && !P.pokedexSeen.includes(prep.newDex)) P.pokedexSeen.push(prep.newDex);
    // Scène d'évolution (rédigée par le MJ dans le paquet) : déposée
    // dans les scènes libres, jouée tout de suite si aucune scène
    // n'est déjà ouverte, sinon elle attend sur l'accueil.
    let sceneId = null;
    if (prep.scene && prep.scene.id && Array.isArray((prep.scene.script || {}).lines)) {
      if (!(P.readyScenes || []).some(s => s && s.id === prep.scene.id)) {
        P.readyScenes.push({
          id: prep.scene.id, title: prep.scene.title || "Évolution",
          kindLabel: prep.scene.kindLabel || "Évolution",
          script: prep.scene.script, readyAt: new Date().toISOString(), watched: false
        });
      }
      sceneId = prep.scene.id;
    }
    save();
    logInput("evolution_appliquee", { residentId: rid, jalon, newDex: prep.consecration ? r.dex : prep.newDex, viaQuest: !!opts.viaQuest });
    toast(prep.consecration
      ? `✨ ${local.name} a reçu sa consécration !`
      : `✨ ${r.name} a évolué en ${prep.newSpecies} !`, 5200);
    renderVillagePanels();
    if (sceneId && !(typeof sceneOverlayOpen === "function" && sceneOverlayOpen())) playScene(sceneId);
    return true;
  } catch (e) {
    toast("⚠️ L'évolution n'a pas pu s'appliquer — Okuba réessaiera. (Le bouton reste là.)");
    return false;
  } finally { evolutionApplying = false; }
}
/* Bouton de la fiche : délégation unique (la fiche vit dans le
   Registre ET dans la modale openFiche, même HTML partagé). */
document.addEventListener("click", e => {
  const btn = e.target && e.target.closest ? e.target.closest("[data-evolve]") : null;
  if (!btn) return;
  applyEvolution(btn.getAttribute("data-evolve"), { playScene: true });
});

function renderVillagePanels() { refreshBuildingStates(); renderRegistre(); updateAttentionArrow(); }
function renderRegistre() {
  $("#vpanel-registre").innerHTML = `
    <div class="reg-head"><img class="okuba-deco-sm" src="assets/okuba/okuba-03.png" alt="" aria-hidden="true">${icon("book")} <strong>Registre du Village</strong> — ${MJ.residents.length} espèce(s) rencontrée(s) sur le périmètre Gén. 1–4 (493). Le Registre garde la trace de tous les habitants, pour toujours.
      <div class="reg-head-btns">
        <button class="buy-btn nav-panel-btn nav-pokedex" id="btn-go-pokedex"><img class="nav-wide-bg" src="assets/nav-wide/pokedex.webp" alt="" aria-hidden="true"><span class="nav-panel-label">Pokédex du village</span></button>
        <button class="buy-btn nav-panel-btn nav-galerie" id="btn-go-galerie"><img class="nav-wide-bg" src="assets/nav-wide/galerie.webp" alt="" aria-hidden="true"><span class="nav-panel-label">Galerie des missions</span></button>
        <button class="buy-btn nav-panel-btn nav-classeur" id="btn-go-collection"><img class="nav-wide-bg" src="assets/nav-wide/classeur.webp" alt="" aria-hidden="true"><span class="nav-panel-label">Classeur de cartes</span></button>
      </div>
    </div>
    ${MJ.residents.map(r => {
      const st = residentStatus(r.id);
      return `<div class="resident-card">
        <img class="res-sprite" src="${villageSprite(r.dex)}" alt="${r.name}">
        <div class="fiche-body">
          <h4>${r.name} ${statusPillHTML(r)}</h4>
          ${ficheInfoHTML(r)}
          <p class="res-note">${r.arrivedNote}</p>
        </div></div>`;
    }).join("")}`;
  const bp = $("#btn-go-pokedex"); if (bp) bp.addEventListener("click", () => showScreen("pokedex"));
  const bg = $("#btn-go-galerie"); if (bg) bg.addEventListener("click", () => showScreen("galerie"));
  const bc = $("#btn-go-collection"); if (bc) bc.addEventListener("click", () => showScreen("collection"));
}
/* L'ancien panneau « Absents » (habitants en mission ou partis) a
   été SUPPRIMÉ le 2026-12-05 à la demande du joueur : son contenu
   était redondant — le Registre affiche déjà, pour chaque habitant,
   la pastille de statut complète (statusPillHTML : « En mission » +
   pastille de retour, ou « Parti »), la fiche détail reprend le
   même contenu (y compris la mention des lettres des partis), et
   les cartes des missions en cours portent le temps restant. */

/* ═══════════════ MISSIONS (3 catégories) ═══════════════ */
/* Durées RÉELLES et horodatées : la durée annoncée (durationMinutes
   de state.json) est la durée vraie — une mission de 3 h dure 3 vraies
   heures. Début et fin sont stockés en horodatages dans l'état local :
   fermer/rouvrir l'appli conserve le temps restant exact, et la
   mission ne se termine ni avant ni après son heure de fin. */
/* MISSIONS D'ÉQUIPE (demande du joueur, 2026-12-01 ; Bible §11bis) :
   chaque mission annonce une taille d'équipe requise (`teamSize`,
   défaut 1) et parfois une COMBINAISON de compétences à couvrir
   (`requiredSkills` : objet { compétence: nombre }, ex.
   { "Bâtisseur": 2, "Médiateur": 1 } — la forme liste ["Bâtisseur"]
   reste lue comme 1 de chaque). La somme des comptes ne dépasse
   jamais teamSize ; les places restantes sont libres. Le lancement
   est impossible tant que l'équipe est incomplète ou que la
   combinaison n'est pas entièrement couverte. AUCUN verrouillage
   vague : tout blocage est une exigence concrète et chiffrée
   affichée sur la carte (le Grand Chantier, par ex., exige 6 Pokémon
   alors que le village de départ n'en compte que 4 — il se débloque
   en grandissant). La durée, elle, reste FIXE : c'est la durée
   annoncée, quelle que soit l'équipe (modèle en vigueur —
   l'adéquation joue sur le récit, pas sur l'horloge). Un Pokémon en
   mission est indisponible, comme avant ; les missions lancées au
   format ancien (assignee unique) sont lues comme des équipes d'un
   seul et menées à terme telles quelles. */
const missionDurationMs = m => (m.durationMinutes || 180) * 60000;
const missionTeamSize = m => Math.max(1, m.teamSize || 1);
/* Combinaison requise normalisée : { compétence: nombre }. */
function missionReqCombo(m) {
  const rs = m && m.requiredSkills;
  if (!rs) return {};
  if (Array.isArray(rs)) { const o = {}; for (const sk of rs) o[sk] = (o[sk] || 0) + 1; return o; }
  return rs;
}
/* TALENT INTERDIT (refonte du tableau, joueur 2026-12-03) :
   convention de données — champ `forbiddenSkill` À PLAT sur la
   ligne de mission (même niveau que `requiredSkills`, ex.
   "Éclaireur") ; repli lu dans le sous-objet `data` de la ligne
   pour les lignes qui y rangent leurs drapeaux (comme
   eventMission). Un seul talent interdit par mission, jamais le
   talent requis de la même mission, posé par le MJ seulement
   quand le village compte au moins 6 résidents. Aucun membre
   d'équipe ne peut porter ce talent. */
function missionForbiddenSkill(m) {
  if (!m) return null;
  const f = m.forbiddenSkill || (m.data && m.data.forbiddenSkill) || null;
  return f ? String(f) : null;
}
const residentCarriesSkill = (r, sk) => !!r && !!sk && residentSkills(r).includes(sk);
const teamHasForbidden = (m, teamIds) => {
  const f = missionForbiddenSkill(m);
  if (!f) return false;
  return (teamIds || []).some(id => residentCarriesSkill(residentById(id), f));
};
/* Compétences d'un résident, d'après sa fiche : la compétence
   innée (skill) et, s'il a évolué, sa 2ᵉ compétence (skill2 ou
   liste skills). Liste fermée validée par le joueur le 2026-12-01
   (14 compétences) — l'appli ne fait que LIRE les fiches. */
function residentSkills(r) {
  if (!r) return [];
  const s = [];
  if (r.skill) s.push(r.skill);
  if (r.skill2 && !s.includes(r.skill2)) s.push(r.skill2);
  if (Array.isArray(r.skills)) for (const x of r.skills) if (x && !s.includes(x)) s.push(x);
  return s;
}
function skillCounts(teamIds) {
  const c = {};
  for (const id of teamIds) { const r = residentById(id); if (r) for (const sk of residentSkills(r)) c[sk] = (c[sk] || 0) + 1; }
  return c;
}
/* FILET DE SÉCURITÉ (règle du joueur, 2026-12-01) : un trait requis
   ne peut être qu'une compétence détenue par au moins un résident
   ACTUEL du village, en nombre suffisant. Si le catalogue porte
   une mission dont le requiredSkills est impossible à couvrir avec
   les résidents présents (compétence absente, ou pas assez de
   porteurs), la mission N'APPARAÎT PAS au tableau des disponibles
   — une mission impossible à lancer ne doit pas être proposée.
   (La taille d'équipe, elle, ne filtre pas : le Grand Chantier
   reste affiché avec son blocage chiffré, comme avant.) */
function missionReqFeasible(m) {
  const combo = missionReqCombo(m);
  const skills = Object.keys(combo);
  const forb = missionForbiddenSkill(m);
  if (!skills.length && !forb) return true;
  const village = {};
  for (const r of MJ.residents) for (const sk of residentSkills(r)) village[sk] = (village[sk] || 0) + 1;
  if (!skills.every(sk => (village[sk] || 0) >= combo[sk])) return false;
  if (!forb) return true;
  /* TEST DE FAISABILITÉ ÉTENDU (refonte 2026-12-03) : quand un
     talent est INTERDIT, il faut qu'au moins une équipe valide
     EXISTE parmi les résidents présents : taille d'équipe exacte
     atteignable avec des résidents éligibles (aucun porteur du
     talent interdit — un porteur à la fois du requis et de
     l'interdit ne peut pas servir), combinaison requise couverte
     par ces seuls éligibles, et le Pokémon obligatoire d'une
     quête (mustInclude) ne doit pas porter l'interdit. Sinon la
     mission est masquée, comme un requis impossible. */
  if (combo[forb]) return false; // l'interdit ne peut pas être un requis
  const eligibles = MJ.residents.filter(r => missionAssignable(r) && !residentCarriesSkill(r, forb));
  if (m.mustInclude) {
    const mi = residentById(m.mustInclude);
    if (!mi || residentCarriesSkill(mi, forb)) return false;
  }
  if (eligibles.length < missionTeamSize(m)) return false;
  const eligCounts = {};
  for (const r of eligibles) for (const sk of residentSkills(r)) eligCounts[sk] = (eligCounts[sk] || 0) + 1;
  return skills.every(sk => (eligCounts[sk] || 0) >= combo[sk]);
}
const skillsCoveredBy = (m, teamIds) => {
  const c = skillCounts(teamIds);
  return Object.entries(missionReqCombo(m)).every(([sk, n]) => (c[sk] || 0) >= n);
};
const teamNames = ids => ids.map(id => residentById(id)).filter(Boolean).map(r => r.name).join(", ");
/* Durée affichée : toujours la durée exacte ; le libellé ne la double
   que s'il dit autre chose (« Quelques heures (3 h) », « 3 jours »). */
function dureeMission(m) {
  const exact = fmtDurationExact(m.durationMinutes || 180);
  return m.durationLabel && m.durationLabel !== exact ? `${m.durationLabel} (${exact})` : exact;
}
/* Sélection d'équipe en cours de composition, par mission (non
   persistée : c'est un brouillon d'écran, l'état ne naît qu'au
   lancement). */
const assignSel = {};
function fmtDurationExact(min) {
  if (min >= 1440) { const j = Math.round(min / 1440); return j + (j > 1 ? " jours" : " jour"); }
  if (min >= 60) { const h = Math.floor(min / 60), r = min % 60; return r ? `${h} h ${String(r).padStart(2, "0")}` : `${h} h`; }
  return `${min} min`;
}
function fmtRemaining(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
  if (d > 0) return `${d} j ${h} h ${String(m).padStart(2, "0")} min restantes`;
  if (h > 0) return `${h} h ${String(m).padStart(2, "0")} min restantes`;
  if (m > 0) return `${m} min ${String(sec).padStart(2, "0")} s restantes`;
  return `${sec} s restantes`;
}
/* ── GRANDS CHANTIERS — CHOIX DU JOUEUR (refonte 2026-12-03) ──────
   Un Grand Chantier est « au tableau » tant qu'une mission de type
   "chantier" du catalogue est disponible ou en cours. Tant qu'il y
   en a un, ni bouton ni fenêtre de choix : un seul chantier à la
   fois. Un chantier TERMINÉ resté au catalogue ne bloque pas un
   nouveau choix (axes restants). */
function chantierAuTableau() {
  return (MJ.missions || []).some(m => m && m.type === "chantier" &&
    ["dispo", "encours"].includes(missionState(m).status));
}
function chantierAspectsRestants() { return CHANTIER_ASPECTS.filter(a => !axisUnlocked(a.axis)); }
/* ── OUVERTURE IMMINENTE (2026-12-15, décision du joueur) ──────
   Quand la récompense d'un Grand Chantier est récupérée, l'appli le
   sait tout de suite (claimedMissions, local) mais l'ouverture
   réelle (jauge + lieu actif + habitant) n'arrive qu'au passage
   suivant du guetteur. En attendant, un état d'attente VISIBLE :
   panneau d'Okuba dans le lieu concerné + petite carte sur
   l'accueil. ZÉRO SPOILER : ni nom, ni type, ni silhouette de
   l'habitant à venir — juste le lieu en préparation. Dès que la
   jauge de l'axe existe (ouverture faite par le guetteur), l'état
   disparaît tout seul : la détection est purement par les données. */
const CHANTIER_LIEUX = [
  { lieu: "moulin",  axis: "electrik", chantierId: "chantier-moulin" },
  { lieu: "chambre", axis: "spectre",  chantierId: "chantier-chambre" },
  { lieu: "salon",   axis: "normal",   chantierId: "chantier-salon" },
  { lieu: "atelier", axis: "sol",      chantierId: "chantier-maison-joueur" },
  { lieu: "cuisine", axis: "feu",      chantierId: "chantier-cuisine" }
];
function ouverturesImminentes() {
  if (!P || !MJ) return [];
  const claimed = new Set(Array.isArray(P.claimedMissions) ? P.claimedMissions : []);
  return CHANTIER_LIEUX.filter(c => !axisUnlocked(c.axis) && claimed.has(c.chantierId));
}
function ouvertureImminentePour(lieuId) {
  return ouverturesImminentes().find(c => c.lieu === lieuId) || null;
}
function ouvertureImminenteHTML() {
  return `<div class="lieu-action-card ouverture-imminente">
    <p class="ouverture-anim" aria-hidden="true">🧹✨</p>
    <p>🎉 <strong>Le chantier est terminé !</strong></p>
    <p>Okuba passe un dernier coup de balai, <strong>l'ouverture est imminente…</strong> Encore un tout petit moment de patience : ce lieu ouvrira dès que tout sera prêt, avec quelqu'un de nouveau à rencontrer.</p>
  </div>`;
}
function renderOuvertureCard() {
  const box = $("#home-ouverture-card"); if (!box || !P) return;
  if (ouverturesImminentes().length) {
    box.innerHTML = `<p>🛠️ <strong>Un lieu se prépare…</strong> Okuba passe un dernier coup de balai, l'ouverture est imminente.</p>`;
    box.classList.remove("hidden");
  } else { box.classList.add("hidden"); box.innerHTML = ""; }
}
/* ── GRANDS CHANTIERS — « PAS MAINTENANT » (2026-12-06, demande
   du joueur) ───────────────────────────────────────────────────
   Sur la carte d'un Grand Chantier DISPONIBLE (jamais lancé), un
   bouton discret « Pas maintenant » : un toucher ouvre une
   confirmation INLINE en deux temps (patron des départs) —
   « Le chantier retournera dans la liste, sans frais. » — et la
   confirmation renvoie le chantier dans le stock des chantiers
   possibles : l'input `chantier_retrait { missionId, axis }`
   part au MJ (qui retirera la mission de la base à son prochain
   passage), le retrait est mémorisé dans P.chantiersRetires
   (champ propre au joueur) et la mission est FILTRÉE du
   catalogue local aussitôt — la carte disparaît, chantierAuTableau()
   repasse faux et la bande « Améliorer ma qualité de vie »
   réapparaît avec les aspects restants. La sélection d'équipe en
   cours (assignSel) est oubliée. Aucun coût, aucune pénalité,
   réclamable autant de fois qu'on veut. LIMITE NETTE : dès que
   le chantier est LANCÉ (mission en cours), le bouton n'existe
   plus — plus d'annulation possible. */
let chantierRetraitConfirmId = null; // chantier en attente de confirmation de retrait (patron des départs)
function normChantiersRetires(v) {
  if (!Array.isArray(v)) return [];
  const out = [], seen = new Set();
  for (const e of v) {
    if (!e || typeof e.id !== "string" || !e.id || seen.has(e.id)) continue;
    seen.add(e.id);
    out.push({ id: e.id, axis: (typeof e.axis === "string" && e.axis) ? e.axis : null });
  }
  return out.slice(-20);
}
/* Axe d'un chantier : champ de la mission si le MJ l'a posé,
   sinon déduit de la pièce concernée (MAISON_ROOMS) ou du lieu. */
function chantierAxisOf(m) {
  if (!m) return null;
  if (typeof m.axis === "string" && m.axis) return m.axis;
  if (m.data && typeof m.data.axis === "string" && m.data.axis) return m.data.axis;
  const room = MAISON_ROOMS.find(r => r.chantierId === m.id);
  if (room) return room.axis;
  const aspect = CHANTIER_ASPECTS.find(a => m.lieu && String(m.lieu).includes(a.lieu));
  return aspect ? aspect.axis : null;
}
/* Filtre du catalogue : les missions chantier retirées par le
   joueur sortent de MJ.missions (donc du tableau, de
   chantierAuTableau et des écrans de lieux). Garde-fou : une
   mission en cours ou terminée localement, ou dont la
   récompense a été récupérée, n'est JAMAIS filtrée — un retrait
   « pas maintenant » ne vise que les chantiers disponibles. */
function appliquerRetraitsChantiers() {
  if (!MJ || !Array.isArray(MJ.missions) || !P) return;
  const retires = new Set(normChantiersRetires(P.chantiersRetires).map(e => e.id));
  if (!retires.size) return;
  MJ.missions = MJ.missions.filter(m => {
    if (!m || !retires.has(m.id)) return true;
    if (!(m.type === "chantier" || String(m.id || "").startsWith("chantier-"))) return true;
    const st = (P.missions || {})[m.id];
    if (st && (st.status === "encours" || st.status === "terminee")) return true;
    if ((P.claimedMissions || []).includes(m.id)) return true;
    return false;
  });
}
/* Zone basse de la carte d'un chantier disponible : le bouton
   discret, ou la confirmation inline quand elle est ouverte. */
function chantierRetraitHTML(m) {
  if (chantierRetraitConfirmId === m.id) {
    return `<div class="chantier-retrait-confirm">
      <p>Le chantier retournera dans la liste, sans frais.</p>
      <div class="depart-confirm-btns"><button class="action-btn aa-btn" data-chantier-retrait-confirm="${m.id}">Confirmer</button><button class="action-btn aa-btn" data-chantier-retrait-cancel="${m.id}">Annuler</button></div>
    </div>`;
  }
  return `<div class="chantier-retrait"><button class="chantier-retrait-btn" data-chantier-retrait="${m.id}">Pas maintenant</button></div>`;
}
/* Confirmation du retrait : voir l'en-tête de section. Ne
   s'applique qu'à un chantier encore DISPONIBLE (double verrou
   avec l'affichage : le bouton n'existe ni en cours ni terminé). */
function retirerChantier(mid) {
  const m = (MJ.missions || []).find(x => x.id === mid);
  chantierRetraitConfirmId = null;
  if (!m || !missionIsChantier(m) || missionState(m).status !== "dispo") { renderMissions(); return; }
  const axis = chantierAxisOf(m);
  P.chantiersRetires = normChantiersRetires([...(P.chantiersRetires || []), { id: mid, axis }]);
  delete assignSel[mid]; // la sélection d'équipe en cours est oubliée
  logInput("chantier_retrait", { missionId: mid, axis });
  appliquerRetraitsChantiers(); // la carte quitte le catalogue local aussitôt : la bande de choix réapparaît
  save();
  renderMissions();
  toast("🔨 C'est noté : le chantier retourne dans la liste, sans frais. Tu choisiras un autre aspect quand tu voudras.", 5000);
}
/* Bandeau du tableau des missions : trois états — (1) choix déjà
   envoyé : le chantier est en préparation chez le MJ ; (2) aucun
   chantier au tableau et des axes restent verrouillés : le bouton
   « Améliorer ma qualité de vie » ; (3) sinon : rien. */
function chantierChoiceStripHTML() {
  if (chantierAuTableau()) return "";
  const restants = chantierAspectsRestants();
  if (P.chantierChoice && P.chantierChoice.axis && !axisUnlocked(P.chantierChoice.axis)) {
    const a = CHANTIER_ASPECTS.find(x => x.axis === P.chantierChoice.axis);
    return `<div class="chantier-choice-strip">
      <h4 class="reserve-title">🌱 Ton Grand Chantier est en préparation</h4>
      <p class="chantier-choice-note">Tu as choisi : <strong>${a ? `${a.emoji} ${a.aspect}` : P.chantierChoice.axis}</strong>. Le MJ prépare le chantier — il apparaîtra ici au tableau, avec sa durée, son équipe et ses compétences requises affichées sur sa carte.</p>
    </div>`;
  }
  if (!restants.length) return "";
  return `<div class="chantier-choice-strip">
    <h4 class="reserve-title">🌱 Un nouvel aspect de ta vie à améliorer ?</h4>
    <p class="chantier-choice-note">Choisis ce que tu veux améliorer en ce moment : le Grand Chantier correspondant apparaîtra au tableau. C'est toi qui décides de l'ordre des déblocages.</p>
    <button class="buy-btn" id="btn-chantier-choice">Améliorer ma qualité de vie</button>
  </div>`;
}
/* Fenêtre de choix : uniquement les aspects des axes ENCORE
   verrouillés. Un toucher = le choix part au MJ (input
   chantier_choix + P.chantierChoice), la fenêtre se ferme et le
   tableau affiche l'état « en préparation ». */
function openChantierChoice() {
  // Choix périmé (axe déjà débloqué, correctif du 2026-12-17) :
  // soldé sur place, il ne bloque pas la fenêtre des aspects restants.
  if (P.chantierChoice && P.chantierChoice.axis && axisUnlocked(P.chantierChoice.axis)) { P.chantierChoice = null; save(); }
  if (chantierAuTableau() || P.chantierChoice) return;
  const list = $("#chantier-aspects");
  if (!list) return;
  const restants = chantierAspectsRestants();
  list.innerHTML = restants.map(a => `
    <button class="chantier-aspect-btn" data-chantier-axis="${a.axis}">
      <span class="chantier-aspect-emoji">${a.emoji}</span>
      <span class="chantier-aspect-text"><strong>${a.aspect}</strong><small>Débloquera ${a.lieu.toLowerCase()}</small></span>
    </button>`).join("") || `<p class="empty-note">Tous les aspects sont déjà débloqués — bravo !</p>`;
  list.querySelectorAll("[data-chantier-axis]").forEach(b => b.addEventListener("click", () => chooseChantierAspect(b.dataset.chantierAxis)));
  $("#chantier-overlay").classList.remove("hidden");
}
function closeChantierChoice() { const o = $("#chantier-overlay"); if (o) o.classList.add("hidden"); }
function chooseChantierAspect(axis) {
  if (P.chantierChoice || chantierAuTableau() || axisUnlocked(axis)) return;
  // « PAS MAINTENANT » (2026-12-06) : re-choisir l'aspect d'un axe
  // lève le retrait des chantiers de cet axe — si le MJ republie
  // le chantier de l'axe (même id), il doit s'afficher.
  if (Array.isArray(P.chantiersRetires)) P.chantiersRetires = P.chantiersRetires.filter(e => !(e && e.axis === axis));
  P.chantierChoice = {
    id: "chantier-choix-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    axis, requestedAt: new Date().toISOString(), gameDate: todayStr()
  };
  logInput("chantier_choix", { id: P.chantierChoice.id, axis, requestedAt: P.chantierChoice.requestedAt, gameDate: P.chantierChoice.gameDate });
  save();
  closeChantierChoice();
  renderMissions();
  const a = CHANTIER_ASPECTS.find(x => x.axis === axis);
  toast(`🌱 C'est noté : « ${a ? a.aspect : axis} » ! Le MJ prépare ton Grand Chantier — il apparaîtra au tableau des missions.`, 5000);
}
function openMissions() { renderMissions(); $("#missions-overlay").classList.remove("hidden"); fitMissionFigures($("#missions-list")); }
$("#btn-missions").addEventListener("click", openMissions);
$("#btn-close-missions").addEventListener("click", () => $("#missions-overlay").classList.add("hidden"));
$("#btn-close-chantier").addEventListener("click", closeChantierChoice);
$("#chantier-overlay").addEventListener("click", e => { if (e.target.id === "chantier-overlay") closeChantierChoice(); });
$("#missions-overlay").addEventListener("click", e => { if (e.target.id === "missions-overlay") $("#missions-overlay").classList.add("hidden"); });

/* État d'une mission du catalogue. CORRECTIF (2026-12-21, règle du
   joueur : « un Grand Chantier donné ne peut être complété qu'une
   seule fois ») : si la récompense a été récupérée (claimedMissions,
   cumul durable jamais purgé), la mission est TERMINÉE pour toujours,
   même quand son instance de P.missions a été purgée (purge des
   détails anciens) — sans ce garde-fou, les Grands Chantiers déjà
   terminés (chantier-chambre, chantier-moulin) réapparaissaient
   « disponibles » au tableau dès que leur instance disparaissait.
   Vaut pour toute mission récupérée : chantier, ouverture de set,
   quête d'évolution, mission ordinaire. */
function missionState(m) {
  const st = P.missions[m.id];
  if (st) return st;
  if ((P.claimedMissions || []).includes(m.id)) return { status: "terminee" };
  return { status: "dispo" };
}
function renderMissions() {
  const cats = { dispo: [], encours: [], terminee: [] };
  const quests = [];
  const chantiers = [];
  const openings = [];
  // Disponibles : le filet de faisabilité des compétences requises
  // s'applique ICI (une mission en cours ou terminée reste affichée).
  // Les QUÊTES D'ÉVOLUTION (evolutionQuest) sont ÉPINGLÉES en haut du
  // tableau, hors de l'assortiment ordinaire : elles ne comptent pas
  // dans les 4 emplacements, ne sont pas filtrées par le filet de
  // faisabilité et n'expirent jamais. En cours/terminées, elles
  // rejoignent leurs catégories avec leur badge.
  for (const m of MJ.missions) {
    const st = missionState(m).status;
    if (m.evolutionQuest && st === "dispo") { quests.push(m); continue; }
    if (missionIsChantier(m) && st === "dispo") { chantiers.push(m); continue; }
    if (missionIsOpening(m) && st === "dispo") { openings.push(m); continue; }
    if (st === "dispo" && !missionReqFeasible(m)) continue;
    cats[st === "dispo" ? "dispo" : st].push(m);
  }
  // TRI PAR DURÉE (refonte du tableau, joueur 2026-12-03) : les
  // disponibles s'affichent des plus rapides aux plus lentes ;
  // départage stable par l'ordre du catalogue (qui suit le _ord
  // des lignes, retiré au chargement) puis par id. Les en cours
  // et terminées gardent leur ordre du catalogue.
  const catalogueIx = new Map(MJ.missions.map((mm, ix) => [mm.id, ix]));
  cats.dispo.sort((a, b) => (a.durationMinutes || 180) - (b.durationMinutes || 180)
    || (catalogueIx.get(a.id) || 0) - (catalogueIx.get(b.id) || 0) || String(a.id).localeCompare(String(b.id)));
  const dispoActives = cats.dispo.length + quests.length + chantiers.length + openings.length;
  $("#missions-badge").textContent = dispoActives || "";
  // (Le bandeau « Colis en réserve » a disparu avec la réserve
  // elle-même — règle du joueur, 2026-12-05 : plus aucun stockage.)
  const chantierStrip = chantierChoiceStripHTML();
  /* ACCÈS ÉVÉNEMENT DISCRET (décision du joueur, 2026-12-06) :
     l'épuration de l'accueil fait disparaître la carte « Événement
     en cours » dès sa consultation — or son bouton « Découvrir »
     était le SEUL chemin vers l'écran Événement. Ce petit lien,
     en tête du tableau, assure la relève : visible UNIQUEMENT
     tant qu'un événement est présent (P.event, toutes phases —
     l'écran Événement gère aussi l'accompli et sa finale), que la
     carte d'accueil ait été consultée ou non ; aucun accès sinon.
     Le clic ferme l'overlay du tableau (quand le tableau y est
     affiché) avant d'ouvrir l'écran Événement. */
  const evBoard = currentEvent();
  const eventAccess = evBoard
    ? `<button type="button" class="event-board-link" id="btn-board-event">🎪 Événement en cours : « ${evBoard.title} » — voir ›</button>`
    : "";
  $("#missions-list").innerHTML = `
    ${eventAccess}
    ${chantierStrip}
    ${chantiers.length ? `<h4 class="mission-cat chantier-cat">🔨 Grands Chantiers <span class="count">(${chantiers.length})</span></h4>
    ${chantiers.map(missionCardHTML).join("")}` : ""}
    ${quests.length ? `<h4 class="mission-cat quest-cat">${icon("moon-stone")} Quêtes d'évolution <span class="count">(${quests.length})</span></h4>
    ${quests.map(missionCardHTML).join("")}` : ""}
    ${openings.length ? `<h4 class="mission-cat opening-cat">🎴 Ouverture de set <span class="count">(${openings.length})</span></h4>
    ${openings.map(missionCardHTML).join("")}` : ""}
    <h4 class="mission-cat cat-dispo">${icon("poke-ball")} Disponibles <span class="count">(${cats.dispo.length})</span></h4>
    ${cats.dispo.map(missionCardHTML).join("") || `<p class="empty-note">Rien de disponible — le MJ renouvellera le tableau.</p>`}
    <h4 class="mission-cat cat-encours">${icon("hammer")} En cours <span class="count">(${cats.encours.length})</span></h4>
    ${cats.encours.map(missionCardHTML).join("") || `<p class="empty-note">Aucune mission en cours.</p>`}
    <h4 class="mission-cat cat-terminee cat-toggle" data-cat-toggle="terminee" role="button" tabindex="0" aria-expanded="false" aria-controls="missions-term-body">${icon("check")} Terminées <span class="cat-chevron" aria-hidden="true">▸</span> <span class="count">(${cats.terminee.length})</span></h4>
    <div class="cat-body hidden" id="missions-term-body">${cats.terminee.map(missionCardHTML).join("") || `<p class="empty-note">Aucune mission terminée pour l'instant.</p>`}</div>`;
  bindMissionCards($("#missions-list"));
  const btnChantier = $("#missions-list #btn-chantier-choice");
  if (btnChantier) btnChantier.addEventListener("click", openChantierChoice);
  const btnBoardEvent = $("#missions-list #btn-board-event");
  if (btnBoardEvent) btnBoardEvent.addEventListener("click", () => { $("#missions-overlay").classList.add("hidden"); showScreen("event"); });
  fitMissionFigures($("#missions-list")); // no-op si le tableau est masqué : openMissions le rappelle après affichage
  // Section « Terminées » DÉPLIABLE (demande du joueur, 2026-12-01) :
  // la bannière sert de bouton, la liste est cachée par défaut.
  // État purement visuel et local à ce rendu : chaque nouveau rendu
  // du tableau (ouverture de la vue comprise) repart replié.
  const termHead = $("#missions-list .cat-toggle");
  if (termHead) {
    const toggleTerm = () => {
      const body = $("#missions-term-body");
      const open = !!body && !body.classList.contains("hidden");
      if (body) body.classList.toggle("hidden", open);
      termHead.setAttribute("aria-expanded", String(!open));
      const ch = termHead.querySelector(".cat-chevron");
      if (ch) ch.textContent = open ? "▸" : "▾";
    };
    termHead.addEventListener("click", toggleTerm);
    termHead.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleTerm(); } });
  }
  for (const m of [...chantiers, ...quests, ...openings, ...cats.dispo]) refreshAssignUI(m.id);
}
/* Badge doré des missions spéciales d'événement. */
const missionEventBadge = m => m.eventMission ? ` <span class="event-badge">${icon("sun-stone")} Événement</span>` : "";
/* Badge et liseré dorés des QUÊTES D'ÉVOLUTION (evolutionQuest) :
   missions épinglées publiées par le MJ quand un habitant est prêt
   sauf sa condition d'espèce. `mustInclude` = id du Pokémon concerné :
   il est pré-coché dans l'équipe et NON décochable (voir
   bindMissionCards et refreshAssignUI). Aucune expiration : même si
   la donnée portait un endsAt, la carte n'affiche aucun compte à
   rebours d'échéance. */
const missionQuestBadge = m => m.evolutionQuest ? ` <span class="quest-badge">${icon("moon-stone")} Quête d'évolution</span>` : "";
/* Cadres spéciaux du tableau (demande du joueur, 2026-12-04) : chaque
   famille importante a SON identité visuelle, immédiatement repérable —
   Grand Chantier = terre cuite, Évolution = violet, Événement = doré,
   Ouverture de set = rouge DS. Voir styles.css (.chantier-mission,
   .quest-mission, .event-mission, .opening-mission). */
const missionIsChantier = m => !!m && (m.type === "chantier" || String(m.id || "").startsWith("chantier-"));
const missionIsOpening = m => !!m && (m.setOpening === true || String(m.id || "").startsWith("ouverture-set-"));
const missionChantierBadge = m => missionIsChantier(m) ? ` <span class="chantier-badge">🔨 Grand Chantier</span>` : "";
const missionOpeningBadge = m => missionIsOpening(m) ? ` <span class="opening-badge">🎴 Ouverture de set</span>` : "";
const missionSpecialBadges = m => `${missionEventBadge(m)}${missionQuestBadge(m)}${missionChantierBadge(m)}${missionOpeningBadge(m)}`;
const missionCardCls = m => `mission-card${m.eventMission ? " event-mission" : ""}${m.evolutionQuest ? " quest-mission" : ""}${missionIsChantier(m) ? " chantier-mission" : ""}${missionIsOpening(m) ? " opening-mission" : ""}`;
/* Bande « chiffres XXL » d'une mission (demande du joueur,
   2026-12-02, capture à l'appui) : la durée et la récompense étaient
   en petit texte discret dans la ligne méta — elles passent dans une
   zone dédiée bien visible, AU MOINS aussi grande que la vignette
   illustrée de la carte (74 px) : deux pastilles côte à côte (ou
   l'une sous l'autre si la largeur manque), libellé en petit caps et
   valeur en très gros (≥ 24 px effectifs, graisse forte, icônes des
   monnaies incluses — les .pix-icon sont en em, elles grandissent
   avec la valeur). Récompense au format existant : « +40 » + icône
   Potins, suffixe « · +10 » + icône Baies quand rewardBaies > 0.
   Utilisée PARTOUT où durée/récompense s'affichent : cartes
   disponibles, en cours, terminées, fermées (événement) et modale
   « Missions en cours » de l'accueil. */
function missionFiguresHTML(m, labelDuree = "Durée estimée", labelReward = "Récompense", opts = null) {
  // Si la mission porte un libellé de durée (« Quelques heures »), il
  // devient le petit caps de la pastille et la durée EXACTE passe en
  // très gros (« 3 h ») : même information que dureeMission(), sans
  // risque de débordement sur mobile.
  const exact = fmtDurationExact(m.durationMinutes || 180);
  const dl = m.durationLabel && m.durationLabel !== exact ? m.durationLabel : labelDuree;
  // Mission EN COURS (opts.endsAt fourni, demande du joueur du
  // 2026-12-02) : les temps s'INVERSENT — la durée de base passe en
  // petit dans le caps du haut (« Durée · 12 h ») et le TEMPS RESTANT
  // passe en très gros sur le fond bleu, au format de la ligne
  // « dans 1 h 11 » (fmtDans), rafraîchi chaque seconde par le
  // ticker des comptes à rebours (sélecteur .mf-num-remaining).
  // Missions disponibles et terminées : inchangées (durée en gros).
  // Récompense en SEGMENTS par monnaie (auto-adaptation, demande du
  // joueur du 2026-12-02 : « Automatise pour que le format soit
  // adapté à la taille des cadres ») : chaque segment « +N <icône> »
  // est insécable, mais les segments peuvent passer à la ligne
  // DANS la pastille quand la combinaison est large (Potins + Baies
  // aux gros montants) — plus jamais de débordement à droite.
  // Couches d'adaptation : (1) segments + retour à la ligne propre
  // (CSS .mf-num en flex-wrap), (2) taille des chiffres en unités
  // de conteneur de la pastille (CSS, clamp), (3) fitMissionFigures()
  // qui réduit encore la taille après rendu si un segment dépasse
  // malgré tout. Vaut pour TOUTES les surfaces du composant
  // (tableau des missions, modale de l'accueil, écran Événement).
  const segs = [`<span class="mf-seg">+${m.rewardPotins || 0} ${icon("potins")}</span>`];
  if (missionBaies(m) > 0) segs.push(`<span class="mf-seg">+${missionBaies(m)} ${baiesIconHTML()}</span>`);
  const rewardPill = `<div class="mf mf-reward"><span class="mf-txt"><small class="mf-label">${labelReward}</small><strong class="mf-num mf-num-reward">${segs.join(`<span class="mf-sep">·</span>`)}</strong></span></div>`;
  if (opts && opts.endsAt) {
    return `<div class="mission-figures">
    <div class="mf mf-duree"><span class="mf-ico">${icon("clock")}</span><span class="mf-txt"><small class="mf-label">${dl} · ${exact}</small><strong class="mf-num mf-num-remaining" data-ends-at="${opts.endsAt}">${fmtDans(opts.endsAt - Date.now())}</strong></span></div>
    ${rewardPill}
  </div>`;
  }
  return `<div class="mission-figures">
    <div class="mf mf-duree"><span class="mf-ico">${icon("clock")}</span><span class="mf-txt"><small class="mf-label">${dl}</small><strong class="mf-num">${exact}</strong></span></div>
    ${rewardPill}
  </div>`;
}
/* Auto-ajustement APRÈS rendu des pastilles « chiffres XXL » :
   pour chaque pastille VISIBLE (les masquées sont ignorées — elles
   seront ajustées à leur ouverture, les appelants rappellent cette
   fonction après affichage), si le contenu déborde encore de son
   cadre (scrollWidth > clientWidth), la taille des chiffres est
   réduite par pas de 2 px, jusqu'à 15 px minimum. Aucun réglage
   au cas par cas : toutes les valeurs, toutes les surfaces. */
function fitMissionFigures(root) {
  const scope = root && root.querySelectorAll ? root : document;
  scope.querySelectorAll(".mission-figures .mf").forEach(pill => {
    if (!pill.clientWidth) return; // surface masquée : ajustée à l'ouverture
    const num = pill.querySelector(".mf-num");
    if (!num) return;
    num.style.fontSize = "";
    let size = parseFloat(getComputedStyle(num).fontSize) || 28;
    let guard = 0;
    while ((pill.scrollWidth > pill.clientWidth + 1 || num.scrollWidth > num.clientWidth + 1) && size > 15 && guard++ < 10) {
      size -= 2;
      num.style.fontSize = size + "px";
    }
  });
}
/* Rangée des participants d'une mission EN COURS (demande du joueur,
   2026-12-04 : « des icônes des pokémons participants illustrés,
   comme quand on veut choisir les participants ») : les mêmes
   pastilles illustrées que le sélecteur d'équipe des missions
   disponibles — même source d'image (villageSprite), même format
   (sprite 26 px + nom à côté) — en lecture seule, affichées sur la
   carte en cours juste au-dessus de la ligne « En cours : … ».
   Équipe vide ou illisible (aucun id résolu en résident) → rien. */
function missionTeamIconsHTML(team) {
  const mates = (team || []).map(id => residentById(id)).filter(Boolean);
  if (!mates.length) return "";
  return `<div class="mission-team-row">${mates.map(r => `<span class="mission-mate"><img src="${villageSprite(r.dex)}" alt="">${r.name}</span>`).join("")}</div>`;
}
/* Carte d'une mission, PARTAGÉE entre le tableau de la Maison
   Commune et l'écran Événement (mission spéciale) : même mécanique
   d'équipe des deux côtés. Une mission d'événement (eventMission)
   porte le badge doré et un liseré doré ; si la fenêtre de son
   événement est close et qu'elle n'a pas été lancée, la carte
   s'affiche SANS contrôles d'assignation (voir eventMissionClosed). */
function missionCardHTML(m) {
    const st = missionState(m);
    const libres = MJ.residents.filter(missionAssignable); // résidents au village seulement (un « parti » ne part plus en mission)
    if (st.status === "encours") {
      const team = missionTeam(st);
      return `<div class="${missionCardCls(m)}">
      <div class="mission-vignette">${m.emoji}</div>
      <div class="mission-body"><h4>${m.title}${missionSpecialBadges(m)}</h4>
      <p class="mission-obj">${m.desc}</p>
      <p class="mission-meta"><span>${icon("town-map")} ${m.lieu}</span></p>
      ${missionFiguresHTML(m, "Durée", "Récompense", { endsAt: st.endsAt })}
      ${missionTeamIconsHTML(team)}
      <p class="mission-status">${icon("hammer")} En cours : ${teamNames(team)} ${team.length > 1 ? "sont" : "est"} sur le coup.${m.evolutionQuest ? "" : ` <span class="mission-countdown" data-ends-at="${st.endsAt}">${icon("hourglass")} ${fmtRemaining(st.endsAt - Date.now())}</span>`}</p>
      ${st.colis ? `<p class="mission-colis">📦 Colis : ${st.colis.emoji} ${st.colis.label}</p>` : ""}</div></div>`;
    }
    if (st.status === "terminee") return `<div class="${missionCardCls(m)}">
      <div class="mission-vignette">${m.emoji}</div>
      <div class="mission-body"><h4>${icon("check")} ${m.title}${missionSpecialBadges(m)}</h4>
      <p class="mission-obj">${m.desc}</p>
      <p class="mission-done-note">Terminée le ${st.doneAt ? new Date(st.doneAt).toLocaleDateString("fr-FR", { timeZone: "Asia/Tokyo" }) : ""} par ${teamNames(missionTeam(st))}</p>
      ${missionFiguresHTML(m, "Durée", "Récompense versée")}
      ${st.recapPending && missionStory(m.id) ? `<button class="buy-btn mission-story-btn" data-story-read="${m.id}">📖 Relire l'histoire</button>` : ""}</div></div>`;
    if (eventMissionClosed(m)) {
      return `<div class="mission-card event-mission">
      <div class="mission-vignette">${m.emoji}</div>
      <div class="mission-body"><h4>${m.title}${missionSpecialBadges(m)}</h4>
      <p class="mission-obj"><strong>Objectif :</strong> ${m.desc}</p>
      <p class="mission-meta"><span>${icon("town-map")} ${m.lieu}</span></p>
      ${missionFiguresHTML(m)}
      <p class="event-closed-note">${icon("hourglass")} Mission spéciale d'événement : la fenêtre de l'événement est close, elle ne peut plus être lancée.</p></div></div>`;
    }
    const size = missionTeamSize(m);
    const forb = missionForbiddenSkill(m);
    const selLibres = (assignSel[m.id] || []).filter(id => libres.some(r => r.id === id)
      && !(forb && m.mustInclude !== id && residentCarriesSkill(residentById(id), forb)));
    // Quête d'évolution : le Pokémon concerné (mustInclude) est pré-coché.
    const sel = (m.mustInclude && libres.some(r => r.id === m.mustInclude) && !selLibres.includes(m.mustInclude))
      ? [m.mustInclude, ...selLibres] : selLibres;
    const residentCount = MJ.residents.filter(r => r.status === "resident").length; // compteur « résidents » : statut resident seulement (les partis ne comptent pas)
    const manqueHabitants = size - residentCount;
    return `<div class="${missionCardCls(m)}">
      <div class="mission-vignette">${m.emoji}</div>
      <div class="mission-body"><h4>${m.title}${missionSpecialBadges(m)}</h4>
      <p class="mission-obj"><strong>Objectif :</strong> ${m.desc}</p>
      <p class="mission-meta"><span>${icon("town-map")} ${m.lieu}</span></p>
      ${missionFiguresHTML(m)}
      <div class="assign-row" data-assign-for="${m.id}">
        ${libres.map(r => { const interdit = !!(forb && residentCarriesSkill(r, forb)); return `<button class="assign-chip${sel.includes(r.id) ? " selected" : ""}${m.mustInclude === r.id ? " must-locked" : ""}${interdit ? " chip-forbidden" : ""}" data-mission="${m.id}" data-resident="${r.id}"><img src="${villageSprite(r.dex)}" alt="">${r.name}${m.mustInclude === r.id ? `<span class="must-tag">Obligatoire</span>` : ""}${interdit ? `<span class="forbidden-tag">Interdit</span>` : ""}</button>`; }).join("") || `<span class="empty-note">Aucun habitant disponible.</span>`}
      </div>
      <div class="team-row">
        <span class="team-count" data-team-count="${m.id}">${icon("team")} Équipe : ${sel.length}/${size}</span>
        ${Object.keys(missionReqCombo(m)).length ? `<span class="req-line">Requis : ${Object.entries(missionReqCombo(m)).map(([sk, n]) => n > 1 ? `${sk} ×${n}` : sk).join(" · ")}</span>` : ""}
        ${forb ? `<span class="req-line forbidden-line">Interdit : ${forb}</span>` : ""}
        ${Object.keys(missionReqCombo(m)).map(sk => `<span class="req-skill" data-req-skill="${sk}" data-mission="${m.id}"></span>`).join("")}
        ${manqueHabitants > 0 ? `<span class="team-block">Équipe requise : ${size} Pokémon (village : ${residentCount}) — encore ${manqueHabitants} habitant${manqueHabitants > 1 ? "s" : ""} nécessaire${manqueHabitants > 1 ? "s" : ""}</span>` : ""}
      </div>
      <button class="assign-btn" data-assign-btn="${m.id}" disabled>Assigner et lancer la mission</button>
      ${missionIsChantier(m) ? chantierRetraitHTML(m) : ""}
      </div></div>`;
}
/* Liaison des contrôles d'équipe d'un conteneur de cartes (tableau
   des missions OU écran Événement) : sélection multi-clic jusqu'à
   la taille requise, puis lancement. refreshAssignUI travaille sur
   tout le document : les deux affichages d'une même mission restent
   synchronisés. */
function bindMissionCards(root) {
  if (!root) return;
  // Relecture de l'histoire d'une mission terminée non récupérée (pop-up de fin de mission).
  root.querySelectorAll("[data-story-read]").forEach(b => b.addEventListener("click", () => openMissionStory(b.dataset.storyRead, true)));
  // « Pas maintenant » des Grands Chantiers (2026-12-06) : ouverture
  // de la confirmation inline, annulation, confirmation du retrait.
  root.querySelectorAll("[data-chantier-retrait]").forEach(b => b.addEventListener("click", () => {
    chantierRetraitConfirmId = b.dataset.chantierRetrait;
    renderMissions();
  }));
  root.querySelectorAll("[data-chantier-retrait-cancel]").forEach(b => b.addEventListener("click", () => {
    chantierRetraitConfirmId = null;
    renderMissions();
  }));
  root.querySelectorAll("[data-chantier-retrait-confirm]").forEach(b => b.addEventListener("click", () => retirerChantier(b.dataset.chantierRetraitConfirm)));
  // sélection d'équipe (multi-clic jusqu'à la taille requise)
  root.querySelectorAll(".assign-chip").forEach(ch => ch.addEventListener("click", () => {
    const mid = ch.dataset.mission, rid = ch.dataset.resident;
    const m = MJ.missions.find(x => x.id === mid);
    // Quête d'évolution : le Pokémon concerné est verrouillé dans l'équipe.
    if (m && m.mustInclude === rid) {
      toast(`🔒 ${residentById(rid)?.name || "Ce Pokémon"} est le Pokémon concerné par cette quête : il part obligatoirement, impossible de le retirer de l'équipe.`);
      return;
    }
    // Talent interdit (refonte 2026-12-03) : un porteur du talent
    // interdit ne peut JAMAIS être sélectionné pour cette mission
    // — blocage explicite, jamais vague.
    const forb = m ? missionForbiddenSkill(m) : null;
    if (forb && residentCarriesSkill(residentById(rid), forb)) {
      toast(`🚫 ${residentById(rid)?.name || "Ce Pokémon"} porte le talent ${forb}, interdit pour cette mission : il ne peut pas faire partie de l'équipe.`);
      return;
    }
    const size = missionTeamSize(m);
    const sel = assignSel[mid] = assignSel[mid] || [];
    if (sel.includes(rid)) assignSel[mid] = sel.filter(id => id !== rid);
    else if (sel.length < size) sel.push(rid);
    else { toast(`👥 Équipe déjà complète pour cette mission (${size} Pokémon) — retire quelqu'un pour changer.`); return; }
    refreshAssignUI(mid);
  }));
  root.querySelectorAll(".assign-btn").forEach(b => b.addEventListener("click", () => {
    const mid = b.dataset.assignBtn;
    const m = MJ.missions.find(x => x.id === mid);
    const team = (assignSel[mid] || []).filter(id => { const rr = residentById(id); return rr && missionAssignable(rr); });
    if (!m || team.length !== missionTeamSize(m) || !skillsCoveredBy(m, team)) return;
    // Talent interdit : le lancement refuse toute équipe contenant
    // un porteur de l'interdit (double verrou avec refreshAssignUI).
    if (teamHasForbidden(m, team)) {
      const f = missionForbiddenSkill(m);
      toast(`🚫 L'équipe contient un porteur du talent ${f}, interdit pour cette mission : retire-le pour pouvoir lancer.`);
      return;
    }
    const now = Date.now(); // un seul « maintenant » : fin − début = durée annoncée, à la ms près
    P.missions[mid] = { status: "encours", team: [...team], assignee: team[0], startedAt: now, endsAt: now + missionDurationMs(m) };
    logInput("assignation", { mission: mid, resident: team[0], residents: [...team], endsAt: P.missions[mid].endsAt });
    delete assignSel[mid];
    save(); renderMissions(); renderEvent(); renderVillagePanels(); initWalkers();
    toast(`🔨 ${teamNames(team)} part${team.length > 1 ? "ent" : ""} en mission pour ${fmtDurationExact(m.durationMinutes || 180)}. Jamais d'échec à Bourg Pointage : seule la durée varie.`);
  }));
}
/* Met à jour, sans re-render, l'état d'assignation d'une carte :
   sélection des chips, compteur « Équipe : x/y », état compté de la
   combinaison requise (« ✓ Bâtisseur 1/1 », « ✗ Médiateur 0/1 ») et
   activation du bouton de lancement (équipe complète ET combinaison
   entièrement couverte). */
function refreshAssignUI(mid) {
  const m = MJ.missions.find(x => x.id === mid);
  if (!m) return;
  const size = missionTeamSize(m);
  const libresIds = MJ.residents.filter(missionAssignable).map(r => r.id);
  const sel = assignSel[mid] = (assignSel[mid] || []).filter(id => libresIds.includes(id));
  // Talent interdit (refonte 2026-12-03) : une sélection devenue
  // invalide (un porteur de l'interdit s'y trouve, hors Pokémon
  // obligatoire d'une quête) est retirée d'office — l'équipe ne
  // peut jamais partir avec un interdit à bord.
  const forb = missionForbiddenSkill(m);
  if (forb) {
    for (let i = sel.length - 1; i >= 0; i--) {
      if (sel[i] !== m.mustInclude && residentCarriesSkill(residentById(sel[i]), forb)) sel.splice(i, 1);
    }
  }
  // Quête d'évolution : le Pokémon concerné (mustInclude), s'il est
  // disponible, est TOUJOURS dans l'équipe — pré-coché et non
  // décochable ; si l'équipe débordait, on retire un autre membre.
  if (m.mustInclude && libresIds.includes(m.mustInclude) && !sel.includes(m.mustInclude)) {
    sel.unshift(m.mustInclude);
    while (sel.length > size) {
      const ix = sel.findIndex((id, i) => i > 0 && id !== m.mustInclude);
      if (ix < 0) break;
      sel.splice(ix, 1);
    }
  }
  $$(`.assign-chip[data-mission="${mid}"]`).forEach(ch => {
    const on = sel.includes(ch.dataset.resident);
    ch.classList.toggle("selected", on);
    ch.classList.toggle("chip-off", !on && sel.length >= size);
    if (forb) ch.classList.toggle("chip-forbidden", residentCarriesSkill(residentById(ch.dataset.resident), forb));
  });
  $$(`[data-team-count="${mid}"]`).forEach(cnt => { cnt.innerHTML = `${icon("team")} Équipe : ${sel.length}/${size}`; });
  let allCovered = true;
  const combo = missionReqCombo(m);
  const counts = skillCounts(sel);
  $$(`[data-req-skill][data-mission="${mid}"]`).forEach(sp => {
    const sk = sp.dataset.reqSkill;
    const need = combo[sk] || 0, have = Math.min(counts[sk] || 0, need);
    if ((counts[sk] || 0) >= need) { sp.className = "req-skill ok"; sp.textContent = `✓ ${sk} ${have}/${need}`; }
    else { sp.className = "req-skill miss"; sp.textContent = `✗ ${sk} ${have}/${need}`; allCovered = false; }
  });
  const noForbidden = !teamHasForbidden(m, sel);
  $$(`[data-assign-btn="${mid}"]`).forEach(btn => { btn.disabled = !(sel.length === size && allCovered && noForbidden); });
}
/* Compte à rebours exact des missions en cours, rafraîchi chaque
   seconde sans re-render complet (aucune sélection n'est perdue). */
setInterval(() => {
  $$(".mission-countdown").forEach(el => {
    const left = +el.dataset.endsAt - Date.now();
    el.innerHTML = left > 0 ? `${icon("hourglass")} ${fmtRemaining(left)}` : `${icon("hourglass")} retour imminent…`;
  });
  // Gros chiffre « temps restant » des pastilles de missions en cours
  // (inversion du 2026-12-02) : même ticker, format fmtDans.
  $$(".mf-num-remaining").forEach(el => {
    el.textContent = fmtDans(+el.dataset.endsAt - Date.now());
  });
  $$(".event-countdown").forEach(el => {
    const left = +el.dataset.endsAt - Date.now();
    el.textContent = left > 0 ? fmtEventLeft(left) : "terminé";
  });
  $$(".retour-pill").forEach(el => {
    const left = +el.dataset.retourEndsAt - Date.now();
    el.textContent = fmtRetour(left);
    el.classList.toggle("done", left <= 0);
  });
}, 1000);
/* Fenêtre de démarrage : les missions qui basculent « terminee »
   pendant les toutes premières secondes d'une session sont celles
   qui se sont terminées PENDANT L'ABSENCE du joueur (appli fermée) —
   leur récompense n'est PAS versée automatiquement : elle attend la
   récupération via la carte « Pendant ton absence » de l'accueil
   (st.recapPending). Les bascules en pleine session gardent le
   comportement historique : versement immédiat + toast. */
let bootFlips = true;
setInterval(() => {
  if (!P || !MJ) return; // boot encore en cours (état pas encore chargé) : rien à basculer
  let changed = false;
  for (const [mid, st] of Object.entries(P.missions)) {
    if (st.status === "encours" && Date.now() >= st.endsAt) {
      st.status = "terminee"; st.doneAt = new Date().toISOString(); changed = true;
      const m = MJ.missions.find(x => x.id === mid);
      if (m) {
        if (bootFlips) st.recapPending = true;
        else { const team = missionTeam(st); P.potins += m.rewardPotins; const gainB = creditMissionBaies(m); markMissionClaimed(mid); const cc = applyColisCompletion(mid); toast(`✅ Mission terminée : « ${m.title} » — +${m.rewardPotins} 🪙${gainB ? ` · +${gainB} Baies` : ""} ! ${teamNames(team)} rentre${team.length > 1 ? "nt" : ""} au village.${cc && cc.lines.length ? " " + cc.lines.join(" ") : ""}`, 5200); }
      }
    }
  }
  if (changed) { save(); renderBandeau(); if (!$("#missions-overlay").classList.contains("hidden")) renderMissions(); if (!$("#screen-home").classList.contains("hidden")) renderHome(); if (!$("#screen-event").classList.contains("hidden")) renderEvent(); renderVillagePanels(); initWalkers(); }
  checkEventScenes(); // scènes d'événement inmanquables : retentées à chaque tick (une scène différée par un flux fragile part dès sa fermeture)
  checkMissionStoryPopups(); // bascules du boot (recapPending), récits arrivés par adoption, pop-ups différées par un overlay : la file est retentée à chaque tick
  flushToastQueue(); // toasts différés pendant une scène : retentés à chaque tick (file vidée dès que plus aucun lecteur de scène n'est ouvert)
  showNextTrophyCeleb(); // célébrations de trophées différées par un flux fragile : retentées à chaque tick
}, 2000);

/* ═══════════════ QUIZ D'OKUBA & COLIS (mécanique validée par le joueur, 2026-12-01) ═══════════════
   Toutes les heures, un quiz JLPT N2 devient prêt : badge « ! » ROUGE
   au-dessus d'Okuba dans le village (voir updateQuizBadge, dessiné à
   chaque image de drawVillage). Toucher Okuba ouvre le quiz ; bonne
   réponse → choix entre 2 colis tirés (par emplacement : 5 % de
   légendaire, 15 % de rare, sinon simple — catalogue de 20 colis
   refondu le 2026-12-02), puis envoi à une équipe en mission. Les questions
   vivent dans le stock MJ `P.quizPool` ([{q, choices:[4], answer,
   notion}]) : l'appli CONSOMME la question affichée, juste ou faux,
   et repousse le prochain quiz d'1 h (P.quiz.nextAt, champ joueur).
   AMENDEMENT n°1 du joueur — ÉLIGIBILITÉ des missions cibles, au gain
   comme à l'envoi : (a) la mission ne porte AUCUN
   colis ; (b) il reste AU MOINS 1 HEURE avant sa fin (le MJ a ainsi
   le temps de préparer les contenus avant le retour de l'équipe).
   AMENDEMENT n°2 — GÉNÉRATION À L'ENVOI : chaque envoi journalise un
   input `colis_envoye` {missionId, title, team, lieu, colisId,
   endsAt} pour TOUS les colis (+ `colis_parcours` pour la Boisson
   protéinée) ; le MJ prépare lettre, potin et photo PENDANT la
   mission et les dépose dans `P.returnScenes` / `P.gallery` (clé
   missionId). AUCUN input n'est journalisé à la récupération.
   Effets TEMPS à l'envoi (endsAt avancé) ; effets COMPLÉTION à la
   récupération (applyColisCompletion, une seule fois, drapeau
   st.colisDone) — les affinités incrémentent DIRECTEMENT la jauge :
   le guetteur détectera le franchissement de seuil, l'appli ne
   déclenche aucune arrivée. SANS RÉSERVE (règle du joueur,
   2026-12-05) : un colis gagné au quiz sans équipe éligible pour
   lui est PERDU — il n'existe plus aucun stockage de colis (les
   anciens champs P.quiz.reserve / reserveDeleted ont disparu). */
/* ── Catalogue des colis — 30 colis (2026-12-02), en trois
   raretés : 19 simples, 7 rares, 4 légendaires. Base de 20 colis
   validés par le joueur : `coupdepouce`, `adresse`, `dore` et
   `surprise` ont disparu — il n'existe plus AUCUN colis
   d'affinité, et le modèle « renforcé » (boosted) est abandonné :
   une entrée de réserve / un colis attaché ne porte plus que son
   id. Les Baies et les cartes de japonais entrent dans les
   récompenses (panier, sauvages, recolte, royale, egaree, duo,
   rapport). S'y ajoute la famille « Relations » (10 colis,
   validée par le joueur le 2026-12-02 au soir) : des colis
   d'ambiance d'équipe dont l'effet joue sur l'entente ENTRE LES
   COÉQUIPIERS de la mission — tiré par le MJ au moment de
   l'envoi (contrat guetteur, étape 6bis) et raconté par la scène
   de retour. Côté appli : aucun montant, aucune jauge, et la
   matrice des relations n'est JAMAIS modifiée ni affichée ; elle
   n'est lue (via relationLevel) que pour l'éligibilité à l'envoi
   des deux colis réservés. `famille: "relations"` marque la
   famille ; `pairMin` / `pairMax` portent le seuil de paire des
   colis réservés (Duo complice : au moins une paire d'équipiers
   à 6 ou plus ; Lettre d'excuses : au moins une paire à 4 ou
   moins). Répartition aux paliers (équilibrage MJ) : les cinq
   petits colis du quotidien en simple ; les deux colis réservés,
   la rumeur (pile ou face) et la photo d'équipe en rare ; la
   Médiation d'Okuba — sans risque — en légendaire. ── */
const COLIS = {
  encas:    { emoji: "🍙", label: "Encas partagé", tag: "simple", desc: "+10 Potins à la récupération de la mission" },
  dessert:  { emoji: "🍰", label: "Dessert du village", tag: "simple", desc: "+25 Potins à la récupération de la mission" },
  piece:    { emoji: "🪙", label: "Pièce ancienne", tag: "simple", desc: "+1 Potin par heure de durée totale de la mission, à la récupération" },
  aimant:   { emoji: "🧲", label: "Aimant à Potins", tag: "simple", desc: "La part Potins de la récompense de la mission est augmentée de 50 % à la récupération" },
  panier:   { emoji: "🧺", label: "Panier de Baies", tag: "simple", desc: "+8 Baies à la récupération de la mission" },
  sauvages: { emoji: "🌿", label: "Baies sauvages", tag: "simple", desc: "+1 Baie par heure de durée totale de la mission, à la récupération" },
  recolte:  { emoji: "🔁", label: "Récolte double", tag: "simple", desc: "La part Baies de la récompense est doublée à la récupération (si la mission n'en a pas : +5 Baies)" },
  outil:    { emoji: "🧰", label: "Outil affûté", tag: "simple", desc: "La mission finit 30 min plus tôt (dès l'envoi)" },
  carte:    { emoji: "🗺️", label: "Carte des raccourcis", tag: "simple", desc: "La mission finit 15 % plus tôt (dès l'envoi)" },
  sablier:  { emoji: "⏳", label: "Sablier", tag: "simple", desc: "La mission finit 2 h plus tôt (dès l'envoi)" },
  ramen:    { emoji: "🍜", label: "Ramen express", tag: "simple", desc: "La mission finit 1 h plus tôt (dès l'envoi), +5 Potins à la récupération" },
  lettre:   { emoji: "💌", label: "Lettre d'un habitant", tag: "simple", desc: "Un habitant écrit à l'équipe pendant la mission — la lettre se lit au retour" },
  potin:    { emoji: "🗞️", label: "Potin croustillant", tag: "simple", desc: "Okuba glissera un potin sur un habitant au retour de l'équipe" },
  photo:    { emoji: "📸", label: "Photo souvenir", tag: "simple", desc: "L'équipe rapportera une photo de la mission (Galerie)" },
  royale:   { emoji: "🍓", label: "Baie royale", tag: "rare", desc: "+15 Baies à la récupération de la mission" },
  fusee:    { emoji: "🚀", label: "Fusée de poche", tag: "rare", desc: "La mission finit 25 % plus tôt (dès l'envoi)" },
  egaree:   { emoji: "🃏", label: "Carte égarée", tag: "rare", desc: "À la récupération, 1 carte de japonais non possédée du set en cours rejoint ta collection (si le set est complet : +10 Baies)" },
  proteine: { emoji: "🥤", label: "Boisson protéinée", tag: "legendaire", desc: "+3 XP pour un membre de l'équipe, au choix (via le MJ)" },
  rapport:  { emoji: "📋", label: "Rapport d'entraînement", tag: "legendaire", desc: "+3 XP pour CHAQUE membre de l'équipe, à la récupération (via le MJ)" },
  duo:      { emoji: "🎴", label: "Duo de cartes", tag: "legendaire", desc: "À la récupération, 2 cartes de japonais non possédées du set en cours rejoignent ta collection (repli : +10 Baies par carte manquante)" },
  gouter:     { emoji: "🍪", label: "Goûter partagé", tag: "simple", famille: "relations", desc: "Un petit goûter à partager en route entre coéquipiers — de quoi réchauffer l'ambiance d'équipe" },
  cadeau:     { emoji: "🎁", label: "Cadeau surprise", tag: "simple", famille: "relations", desc: "Un cadeau surprise pour un coéquipier : l'intention réchauffe l'ambiance… quand elle tombe juste" },
  piquenique: { emoji: "🥪", label: "Pique-nique improvisé", tag: "simple", famille: "relations", desc: "Une pause pique-nique improvisée, pour souffler ensemble au milieu de la mission" },
  rate:       { emoji: "🧦", label: "Cadeau raté", tag: "simple", famille: "relations", desc: "Un cadeau choisi avec amour mais à côté de la plaque : ça peut attendrir… ou agacer" },
  boisson:    { emoji: "🍵", label: "Boisson de l'amitié", tag: "simple", famille: "relations", desc: "Une boisson chaude à partager : l'amitié se réchauffe autour d'une tasse" },
  complice:   { emoji: "🤝", label: "Duo complice", tag: "rare", famille: "relations", pairMin: 6, desc: "Pour les équipes déjà très complices : un moment à deux qui peut souder encore plus fort" },
  excuses:    { emoji: "✉️", label: "Lettre d'excuses", tag: "rare", famille: "relations", pairMax: 4, desc: "Une lettre pour recoller les morceaux dans une équipe fâchée" },
  rumeur:     { emoji: "👂", label: "Rumeur croustillante", tag: "rare", famille: "relations", desc: "Okuba laisse traîner une rumeur croustillante… pile ou face pour l'ambiance de l'équipe" },
  photoequipe:{ emoji: "🤳", label: "Photo d'équipe", tag: "rare", famille: "relations", desc: "L'équipe prend une photo souvenir ensemble (Galerie) — et poser côte à côte, ça rapproche" },
  mediation:  { emoji: "🕊️", label: "Médiation d'Okuba", tag: "legendaire", famille: "relations", desc: "Okuba en personne vient apaiser l'équipe : ambiance adoucie à coup sûr, et protégée jusqu'au retour" }
};
const COLIS_SIMPLES = ["encas", "dessert", "piece", "aimant", "panier", "sauvages", "recolte", "outil", "carte", "sablier", "ramen", "lettre", "potin", "photo", "gouter", "cadeau", "piquenique", "rate", "boisson"];
const COLIS_RARES = ["royale", "fusee", "egaree", "complice", "excuses", "rumeur", "photoequipe"];
const COLIS_LEGENDAIRES = ["proteine", "rapport", "duo", "mediation"];
const COLIS_MIN_RESTANT_MS = 3600000; // amendement n°1 : au moins 1 h avant la fin de la mission
const QUIZ_BAIES_REWARD = 5; // bonne réponse au quiz d'Okuba : +5 BAIES, créditées par l'appli au moment de la réponse (décision du joueur, 2026-12-02 — l'étude finance les boosters, en complément des crédits MJ). Un échec ne crédite rien.

function quizReady() {
  if (!P || !Array.isArray(P.quizPool) || !P.quizPool.length) return false;
  const na = P.quiz && P.quiz.nextAt ? Date.parse(P.quiz.nextAt) : NaN;
  return isNaN(na) || Date.now() >= na;
}
/* Clé de consommation d'une question de quiz (filet anti-résurrection
   à l'adoption) : pour l'ancien format textuel, c'est le texte `q`
   lui-même (comportement historique inchangé) ; pour le format CARTE
   ({ cardId, dir, choices… }, 2026-12-02), une clé synthétique stable
   construite sur la carte, la direction et les choix — une question
   carte consommée ne doit pas plus ressusciter qu'une textuelle. */
function quizQuestionKey(q) {
  if (!q || typeof q !== "object") return null;
  if (q.q) return q.q;
  if (q.cardId) return "card:" + q.cardId + ":" + (q.dir || "") + ":" + (Array.isArray(q.choices) ? q.choices.join("~") : "");
  return null;
}
/* Missions cibles d'un colis (amendement n°1) : en cours, SANS colis,
   et à au moins 1 h de leur fin. */
function colisTargets() {
  if (!P || !MJ) return [];
  return Object.entries(P.missions)
    .filter(([, st]) => st.status === "encours" && !st.colis && (st.endsAt - Date.now()) >= COLIS_MIN_RESTANT_MS)
    .map(([mid, st]) => ({ mid, st, m: MJ.missions.find(x => x.id === mid) }))
    .filter(x => x.m)
    .sort((a, b) => a.st.endsAt - b.st.endsAt);
}
/* ── Éligibilité « Relations » à l'envoi (2026-12-02) ──
   Un colis de la famille Relations se partage entre coéquipiers :
   il exige une équipe d'AU MOINS 2 Pokémon. Les deux colis
   réservés exigent en plus une paire d'équipiers dont l'entente
   franchit leur seuil — lue via relationLevel() dans la matrice
   MJ, JAMAIS affichée : les messages de refus sont neutres et ne
   révèlent aucun chiffre. L'appli ne modifie jamais la matrice :
   l'effet du colis est tiré et appliqué par le MJ à l'envoi. */
function colisIsRelations(id) { const d = COLIS[id]; return !!(d && d.famille === "relations"); }
function teamPairs(team) {
  const out = [];
  for (let i = 0; i < team.length; i++) for (let j = i + 1; j < team.length; j++) out.push([team[i], team[j]]);
  return out;
}
/* Message de refus si la mission `st` ne peut pas recevoir ce
   colis ; null si elle le peut — ou si le colis n'est pas de la
   famille Relations (aucune condition supplémentaire). */
function colisRelationsRefus(colisId, st) {
  const d = COLIS[colisId];
  if (!d || d.famille !== "relations") return null;
  const team = st ? missionTeam(st) : [];
  if (team.length < 2) return "Ce colis se partage : il faut une équipe d'au moins 2 Pokémon.";
  const pairs = teamPairs(team);
  if (typeof d.pairMin === "number" && !pairs.some(([a, b]) => relationLevel(a, b) >= d.pairMin)) return "Ce colis a besoin d'une équipe déjà très complice.";
  if (typeof d.pairMax === "number" && !pairs.some(([a, b]) => relationLevel(a, b) <= d.pairMax)) return "Ce colis sert à recoller une équipe fâchée.";
  return null;
}
/* Cibles d'un colis DONNÉ : les missions éligibles au sens
   général (colisTargets), filtrées par les conditions propres
   au colis (famille Relations). Pour les autres colis, c'est
   exactement colisTargets(). */
function colisTargetsFor(colisId) {
  return colisTargets().filter(({ st }) => colisRelationsRefus(colisId, st) === null);
}
/* Quand des missions sont éligibles en général mais AUCUNE pour
   ce colis Relations : le message neutre qui explique pourquoi
   (seuil de paire jamais atteint si au moins une équipe a la
   taille requise ; sinon, équipes trop petites partout).
   null s'il n'y a aucune cible générale ou si le colis n'est
   pas de la famille. */
function colisRelationsNoTargetMessage(colisId) {
  const d = COLIS[colisId];
  if (!d || d.famille !== "relations") return null;
  const targets = colisTargets();
  if (!targets.length) return null;
  if (targets.some(({ st }) => missionTeam(st).length >= 2)) {
    if (typeof d.pairMin === "number") return "Ce colis a besoin d'une équipe déjà très complice.";
    if (typeof d.pairMax === "number") return "Ce colis sert à recoller une équipe fâchée.";
  }
  return "Ce colis se partage : il faut une équipe d'au moins 2 Pokémon.";
}
/* Tirage d'un emplacement, trois raretés (catalogue 2026-12-02) :
   5 % de légendaire (inchangé), 15 % de rare (probabilité
   intermédiaire choisie à la refonte : assez fréquent pour être
   vu régulièrement — environ 1 emplacement sur 7 — sans dévaluer
   les simples), sinon un simple (80 %). Les pools incluent la
   famille Relations depuis le catalogue de 30 : les taux par
   palier sont inchangés. */
const COLIS_LEG_RATE = 0.05, COLIS_RARE_RATE = 0.15;
function drawColisSlot(rand) {
  rand = rand || Math.random;
  const r = rand();
  const pool = r < COLIS_LEG_RATE ? COLIS_LEGENDAIRES
    : (r < COLIS_LEG_RATE + COLIS_RARE_RATE ? COLIS_RARES : COLIS_SIMPLES);
  return { id: pool[Math.floor(rand() * pool.length)] };
}
/* Paire proposée au joueur : jamais deux fois le même colis. */
function drawColisPair(rand) {
  rand = rand || Math.random;
  const a = drawColisSlot(rand);
  let b = drawColisSlot(rand), tries = 0;
  while (b.id === a.id && tries < 10) { b = drawColisSlot(rand); tries++; }
  if (b.id === a.id) { // aléa dégénéré (constant) : le suivant du catalogue complet
    const pool = COLIS_SIMPLES.concat(COLIS_RARES, COLIS_LEGENDAIRES);
    b = { id: pool[(pool.indexOf(a.id) + 1) % pool.length] };
  }
  return [a, b];
}
/* ── Migration du catalogue (refonte 2026-12-02) ──
   Les anciens ids (coupdepouce, adresse, dore, surprise) peuvent
   encore traîner dans l'état du joueur (missions en cours ou
   terminées non récupérées). Règle, sans crash ni perte
   silencieuse : un colis inconnu déjà ATTACHÉ à une mission est
   réécrit en Encas partagé (il sera traité comme tel à la
   récupération — filet doublé dans colisCompletionCalc via
   colisKnownOrEnacs). Le nom et l'émoji attachés sont rafraîchis
   depuis le catalogue, et le drapeau « boosted » disparaît.
   (La réserve de colis, elle, n'existe plus depuis le 2026-12-05 :
   ses entrées éventuelles sont écartées par les normalisations
   de P.quiz, sans migration.) Appelée au chargement de l'état
   local et après chaque adoption de l'état MJ. */
function colisKnownOrEnacs(id) { return COLIS[id] ? id : "encas"; }
function migrateColisCatalogue() {
  if (!P) return;
  if (P.missions) Object.values(P.missions).forEach(st => {
    if (!st || !st.colis) return;
    const id = colisKnownOrEnacs(st.colis.id);
    st.colis = { id, label: COLIS[id].label, emoji: COLIS[id].emoji, appliedData: st.colis.appliedData || {} };
  });
}
/* (La migration est appliquée dans boot(), juste après loadPlayer(),
   et après chaque adoption d'état — voir migrateColisCatalogue.) */
/* Badge « ! » rouge au-dessus d'Okuba : élément DOM positionné en %
   de la scène (même logique que sa bulle), rafraîchi à chaque image
   du village ; invisible dès que le quiz n'est plus prêt. */
function updateQuizBadge() {
  const b = $("#okuba-quiz-badge");
  if (!b) return;
  if (!quizReady() || !okubaWalker) { b.classList.add("hidden"); return; }
  const cx = okubaWalker.x * TILE + TILE / 2;
  const top = okubaWalker.y * TILE + TILE / 2 - VILLAGE_SPRITE - 46;
  b.style.left = (cx / (COLS * TILE) * 100) + "%";
  b.style.top = (top / (ROWS * TILE) * 100) + "%";
  b.classList.remove("hidden");
}

/* Badge « ! » d'évolution au-dessus des habitants prêts à évoluer
   (demande du joueur, 2026-12-22) : MÊME badge que celui du quiz
   d'Okuba — même classe CSS (.okuba-quiz-badge : pastille rouge de
   34 px, bordure crème, rebond quiz-bounce, pointer-events: none) —
   mais un élément par habitant concerné, créé à la demande dans le
   même cadre (.village-frame) et positionné en % de la scène,
   exactement comme updateQuizBadge, à chaque image du village
   (appelé par drawVillage juste après updateQuizBadge).
   Condition d'affichage (règle du joueur, 2026-12-22) : le badge
   est aligné sur l'état du BOUTON d'évolution de la fiche —
   evolutionButtonState(r) doit être vrai, c'est-à-dire conditions
   du jalon TOUTES remplies ET paquet valide présent. Un paquet
   « prêt SAUF condition » (quête d'évolution encore à accomplir)
   ne donne donc PAS de badge : il n'apparaît qu'au moment où le
   bouton devient actif (quête terminée comprise). Aucun paquet →
   aucun badge. Repli state.json : evolutionPrep y est absent →
   MJ.evolutionPrep indéfini → garde d'entrée ci-dessous → aucun
   badge (même garde que evolutionPrepFor pour le bouton). */
const evoBadgeEls = {}; // residentId -> élément DOM du badge « ! » d'évolution
/* Retrait SYNCHRONE et explicite du badge « ! » d'un habitant
   (exigence du joueur, 2026-12-22 : « Il faut coder pour que la
   visualisation de la scène enlève dans la foulée et
   instantanément l'icône "!" »). Appelé par applyEvolution dès
   que la fiche est alignée en mémoire, AVANT le dépôt et la
   lecture de la scène : l'icône disparaît dans la même mise à
   jour d'état que l'évolution elle-même — aucun état transitoire
   où la scène se joue avec le badge encore affiché, aucune
   attente de la prochaine image de drawVillage (boucle arrêtée
   hors de l'écran village) ni du passage du guetteur. Le chemin
   retour de quête (markMissionClaimed → applyEvolution) passe
   par le même retrait. updateEvoBadges reste le filet à chaque
   image du village. */
function removeEvoBadge(rid) {
  const b = evoBadgeEls[rid];
  if (b) { b.remove(); delete evoBadgeEls[rid]; }
  /* Boutons « fiche » des bulles OUVERTES de ce résident : retour
     à la couleur normale dans la MÊME mise à jour (la pastille
     rouge « évolution » n'a plus de raison d'être une fois
     l'évolution appliquée — voir paintFicheBtnEvo). */
  if (typeof relationBubbleId !== "undefined" && relationBubbleId === rid) {
    const fb = $("#relation-bubble-fiche");
    if (fb) fb.classList.remove("fiche-btn-evo");
  }
  const rb = document.querySelector(".room-bubble");
  if (rb && rb.dataset && rb.dataset.rid === rid) {
    const rfb = rb.querySelector(".bubble-fiche-btn");
    if (rfb) rfb.classList.remove("fiche-btn-evo");
  }
}
/* Couleur de la pastille « fiche » d'une bulle (demande du
   joueur, 2026-12-22) : quand le résident qui parle a un badge
   « ! » actif, la pastille passe en rouge plein (classe
   fiche-btn-evo, voir styles.css) — on sait d'un coup d'œil où
   se rendre pour l'évolution. MÊME calcul partagé que le badge
   et le bouton d'évolution : evolutionButtonState, aucune
   logique parallèle. Posée à la CRÉATION de chaque bulle
   (village et pièces des lieux) ; retirée par removeEvoBadge
   dans la même mise à jour que le retrait du badge. */
function paintFicheBtnEvo(btn, rid) {
  if (!btn) return;
  const r = residentById(rid);
  btn.classList.toggle("fiche-btn-evo", !!(r && typeof evolutionButtonState === "function" && evolutionButtonState(r)));
}
function updateEvoBadges() {
  const prep = (MJ && MJ.evolutionPrep && typeof MJ.evolutionPrep === "object" && !Array.isArray(MJ.evolutionPrep)) ? MJ.evolutionPrep : null;
  const shown = new Set();
  if (prep) {
    const frame = document.querySelector(".village-frame");
    if (frame) {
      const now = performance.now();
      for (const w of walkers) {
        const r = residentById(w.id);
        if (!r || !evolutionButtonState(r)) continue;
        shown.add(w.id);
        let b = evoBadgeEls[w.id];
        if (!b) {
          b = document.createElement("div");
          b.className = "okuba-quiz-badge evo-badge";
          b.setAttribute("aria-hidden", "true");
          b.textContent = "!";
          frame.appendChild(b);
          evoBadgeEls[w.id] = b;
        }
        const cx = w.x * TILE + TILE / 2;
        // TYPE VOL : le badge suit le sprite en altitude (même lift
        // que le dessin du marcheur dans drawVillage) ; au sol,
        // lift = 0 et la formule est celle du badge d'Okuba.
        const lift = w.flying ? 36 + Math.sin(now / 320 + w.y) * 5 : 0;
        const top = w.y * TILE + TILE / 2 - VILLAGE_SPRITE - 46 - lift;
        b.style.left = (cx / (COLS * TILE) * 100) + "%";
        b.style.top = (top / (ROWS * TILE) * 100) + "%";
      }
    }
  }
  // Badges des habitants qui ne sont plus concernés (évolution
  // appliquée et paquet consommé, parti en mission, rentré à
  // l'intérieur, repli sans paquet…) : éléments retirés du cadre.
  for (const id of Object.keys(evoBadgeEls)) {
    if (!shown.has(id)) { evoBadgeEls[id].remove(); delete evoBadgeEls[id]; }
  }
}

/* ── Modale du quiz : machine à étapes ──
   question → (faux) wrong | (juste) pair → team →
   [member si Boisson protéinée] → done ;
   sans équipe éligible pour le colis choisi : pair → lost
   (le colis est PERDU — plus de réserve depuis le 2026-12-05) ;
   revalidation échouée à l'envoi : → lost aussi. */
let quizUI = null;
function openQuiz() {
  if (!quizReady()) return;
  dedupeQuestionChoices(P.quizPool[0]); // filet « choix en double » (2026-12-29) : question nettoyée en place avant affichage
  quizUI = { step: "question", question: P.quizPool[0], pair: null, chosen: null, mid: null, doneText: "", lostNote: null };
  $("#quiz-overlay").classList.remove("hidden");
  renderQuiz();
}
function closeQuiz() { $("#quiz-overlay").classList.add("hidden"); quizUI = null; setTimeout(() => checkEventScenes(), 60); } // une scène d'événement différée par le quiz part dès sa fermeture
$("#btn-close-quiz").addEventListener("click", closeQuiz);
$("#quiz-overlay").addEventListener("click", e => { if (e.target.id === "quiz-overlay") closeQuiz(); });
function bindQuizClose(box) { box.querySelectorAll("[data-quiz-close]").forEach(b => b.addEventListener("click", closeQuiz)); }
function renderQuiz() {
  const box = $("#quiz-content");
  if (!box || !quizUI) return;
  const q = quizUI;
  if (q.step === "question") {
    const qu = q.question;
    const quIcon = questionCardIconHTML(qu);
    const cardQ = cardQuestionHTML(qu); // format carte (2026-12-02) : la question EST la carte, partie testée floutée ; "" pour l'ancien format textuel
    box.innerHTML = `
      <p class="quiz-okuba">Okuba brandit une fiche de la pointeuse : « Quiz de la Pointeuse ! Une question de japonais N2 — si tu réponds juste, je te laisse choisir un colis pour une équipe en mission. »</p>
      ${"" /* NOTION MASQUÉE pendant la question (bug signalé par le joueur, 2026-12-02) : la pastille affichait qu.notion au-dessus de l'énoncé — c'était littéralement la réponse. La notion ne doit apparaître NULLE PART dans la vue question. */}
      ${cardQ ? `<div class="quiz-q-card">${cardQ}</div>` : quIcon ? `<div class="quiz-q-row">${quIcon}<p class="quiz-question">${qu.q}</p></div>` : `<p class="quiz-question">${qu.q}</p>`}
      <div class="quiz-choices">${qu.choices.map((c, i) => `<button class="quiz-choice" data-quiz-choice="${i}">${c}</button>`).join("")}</div>`;
    box.querySelectorAll("[data-quiz-choice]").forEach(b => b.addEventListener("click", () => answerQuiz(+b.dataset.quizChoice)));
    return;
  }
  if (q.step === "wrong") {
    const wIcon = questionCardIconHTML(q.question);
    const wText = `<p class="quiz-verdict ko">❌ Pas tout à fait.</p>
      <p class="quiz-okuba">La bonne réponse était : <strong>${q.question.choices[q.question.answer]}</strong>. Okuba tamponne la fiche sans un mot de plus. Prochain quiz dans une heure.</p>`;
    box.innerHTML = `
      ${wIcon ? `<div class="quiz-q-row">${wIcon}<div class="quiz-q-main">${wText}</div></div>` : wText}
      <button class="action-btn" data-quiz-close="1">Fermer</button>`;
    bindQuizClose(box);
    return;
  }
  if (q.step === "pair") {
    const dest = colisTargets().length ? "Choisis le colis, puis l'équipe qui le recevra." : "Aucune équipe n'est en mission éligible en ce moment : le colis que tu choisiras sera perdu.";
    box.innerHTML = `
      <p class="quiz-verdict ok">✅ Bonne réponse ! +${QUIZ_BAIES_REWARD} Baies</p>
      <p class="quiz-okuba">Okuba te présente deux colis. ${dest}</p>
      <div class="colis-pair">${q.pair.map((c, i) => { const d = COLIS[c.id]; return `<button class="colis-card${d.tag === "legendaire" ? " legendaire" : d.tag === "rare" ? " rare" : ""}" data-quiz-colis="${i}">
        <span class="colis-emoji">${d.emoji}</span>
        <span class="colis-label">${d.label}</span>
        ${d.tag === "legendaire" ? `<span class="colis-tag">LÉGENDAIRE</span>` : d.tag === "rare" ? `<span class="colis-tag rare">RARE</span>` : ""}
        <span class="colis-desc">${d.desc}</span>
      </button>`; }).join("")}</div>`;
    box.querySelectorAll("[data-quiz-colis]").forEach(b => b.addEventListener("click", () => chooseColis(+b.dataset.quizColis)));
    return;
  }
  if (q.step === "team") {
    const targets = colisTargetsFor(q.chosen.id); // filtrées par les conditions du colis choisi (famille Relations)
    const d = COLIS[q.chosen.id];
    box.innerHTML = `
      <p class="quiz-okuba">${d.emoji} <strong>${d.label}</strong> — à quelle équipe l'envoyer ? (missions en cours, sans colis, à plus d'1 h de leur fin)</p>
      <div class="quiz-teams">${targets.map(({ mid, m, st }) => `<button class="quiz-team" data-quiz-team="${mid}">
        <span class="quiz-team-title">${m.emoji ? m.emoji + " " : ""}${m.title}</span>
        <span class="quiz-team-meta">Se termine à ${fmtHeureFin(st.endsAt)} · dans ${fmtDans(st.endsAt - Date.now())}</span>
        <span class="mh-team">${mhTeamHTML(st)}</span>
      </button>`).join("") || `<p class="empty-note">Plus aucune équipe éligible pour le moment.</p>`}</div>`;
    box.querySelectorAll("[data-quiz-team]").forEach(b => b.addEventListener("click", () => chooseColisTeam(b.dataset.quizTeam)));
    return;
  }
  if (q.step === "member") {
    const st = P.missions[q.mid];
    const team = st ? missionTeam(st) : [];
    box.innerHTML = `
      <p class="quiz-okuba">🥤 Boisson protéinée : quel membre de l'équipe la boit ? (+3 XP, transmis au MJ)</p>
      <div class="quiz-teams">${team.map(id => { const r = residentById(id); return r ? `<button class="quiz-team" data-quiz-member="${id}"><span class="mh-team"><span class="lieu-pres-chip"><img src="${villageSprite(r.dex)}" alt=""> ${r.name}</span></span></button>` : ""; }).join("")}</div>`;
    box.querySelectorAll("[data-quiz-member]").forEach(b => b.addEventListener("click", () => sendColis(quizUI.mid, quizUI.chosen, { residentId: b.dataset.quizMember })));
    return;
  }
  if (q.step === "lost") {
    const d = COLIS[q.chosen.id];
    box.innerHTML = `
      <p class="quiz-verdict ok">✅ Bonne réponse ! +${QUIZ_BAIES_REWARD} Baies</p>
      ${q.lostNote ? `<p class="quiz-okuba">${q.lostNote}</p>` : `<p class="quiz-okuba">Okuba secoue doucement la tête : « Aucune équipe ne peut recevoir ce colis en ce moment… il est perdu. Le prochain quiz arrive dans une heure. »</p>`}
      <p class="quiz-okuba">${d.emoji} <strong>${d.label}</strong> n'a pas pu partir : sans équipe éligible au moment du choix, le colis est perdu.</p>
      <button class="action-btn" data-quiz-close="1">Fermer</button>`;
    bindQuizClose(box);
    return;
  }
  if (q.step === "done") {
    box.innerHTML = `
      <p class="quiz-verdict ok">📦 Colis envoyé !</p>
      <p class="quiz-okuba">${q.doneText || "L'équipe le recevra sur le terrain."}</p>
      <button class="action-btn" data-quiz-close="1">Fermer</button>`;
    bindQuizClose(box);
    return;
  }
}
function answerQuiz(idx) {
  if (!quizUI || quizUI.step !== "question") return;
  const qu = quizUI.question;
  const ok = idx === qu.answer;
  // Consommation : la question affichée est retirée du pool, juste ou faux.
  const qi = P.quizPool.indexOf(qu);
  if (qi >= 0) P.quizPool.splice(qi, 1);
  const quKey = quizQuestionKey(qu);
  if (quKey && !P.quizConsumed.includes(quKey)) { P.quizConsumed.push(quKey); if (P.quizConsumed.length > 50) P.quizConsumed = P.quizConsumed.slice(-50); }
  // Maîtrise par carte (2026-12-02) : la réponse alimente les stats
  // de la carte testée — uniquement au format carte (cardId présent) ;
  // l'ancien format textuel ne comptabilise rien.
  if (qu.cardId) recordCardResult(qu.cardId, ok, qu.dir || "sens");
  const fxZ = drainMasteryFX(); // animation étoile si cette réponse vient de maîtriser la carte (2026-12-04)
  if (fxZ.length) showMasteryFX(document.querySelector("#quiz-overlay"), cardTitleOf(fxZ[0].cardId), fxZ[0].regained);
  if (!P.quiz || typeof P.quiz !== "object") P.quiz = { nextAt: null };
  P.quiz = { nextAt: P.quiz.nextAt || null }; // forme stricte { nextAt } : aucun champ de réserve ne survit (2026-12-05)
  P.quiz.nextAt = new Date(Date.now() + 3600000).toISOString(); // prochain quiz dans 1 h, réussi ou raté
  // Bonne réponse : +5 Baies, créditées ICI, une seule fois — la
  // question vient d'être consommée ci-dessus et la garde d'entrée
  // (quizUI.step === "question") interdit tout second passage ;
  // un échec ne crédite rien. Pas d'input journalisé : les réponses
  // au quiz n'en produisent jamais (même patron que les récompenses
  // de mission, portées par l'état seul).
  if (ok) P.baies = (P.baies || 0) + QUIZ_BAIES_REWARD;
  save();
  if (ok) renderBandeau(); // la pilule Baies de l'en-tête se met à jour derrière la modale
  if (!ok) { quizUI.step = "wrong"; renderQuiz(); return; }
  // La paire est TOUJOURS tirée (2026-12-05 : plus de pré-contrôle
  // de réserve pleine — la réserve n'existe plus ; si aucune équipe
  // n'est éligible pour le colis choisi, il sera perdu, et l'écran
  // « pair » l'annonce dès le choix).
  quizUI.pair = drawColisPair();
  quizUI.step = "pair";
  renderQuiz();
}
function chooseColis(i) {
  if (!quizUI || quizUI.step !== "pair") return;
  const c = quizUI.pair[i];
  if (!c) return;
  quizUI.chosen = c;
  proceedColisDestination();
}
function proceedColisDestination() {
  if (!quizUI || !quizUI.chosen) return;
  if (colisTargetsFor(quizUI.chosen.id).length) { quizUI.step = "team"; renderQuiz(); return; }
  // Aucune équipe éligible POUR CE COLIS : le colis est PERDU
  // (règle du joueur, 2026-12-05 — la réserve de colis a été
  // supprimée : plus aucun stockage, aucune écriture, aucun input).
  // Pour un colis Relations dont les conditions ne sont remplies
  // par aucune équipe en mission, la note neutre explique pourquoi
  // (jamais de chiffre) ; elle s'affiche à l'étape « lost ».
  quizUI.lostNote = colisRelationsNoTargetMessage(quizUI.chosen.id);
  quizUI.step = "lost"; renderQuiz();
}
function chooseColisTeam(mid) {
  if (!quizUI || quizUI.step !== "team") return;
  quizUI.mid = mid;
  if (quizUI.chosen.id === "proteine") { quizUI.step = "member"; renderQuiz(); return; }
  sendColis(mid, quizUI.chosen, {});
}
/* ── Envoi d'un colis à une mission ──
   Attache le colis à l'état de la mission, applique les effets TEMPS
   (fin avancée), journalise `colis_envoye` pour TOUS les colis
   (amendement n°2 : le MJ prépare les contenus pendant la mission) et
   `colis_parcours` pour la Boisson protéinée. L'envoi ne peut venir
   QUE du flux direct du quiz (question → pair → team → [member]) :
   la réserve de colis a été supprimée le 2026-12-05, il n'existe
   plus aucun envoi différé.
   REVALIDATION À L'ENVOI (audit d'équilibrage, 2026-12-01) :
   sendColis est le point de commit de tout le flux — il RECALCULE
   l'éligibilité de la mission cible avant la moindre mutation
   (mêmes conditions que colisTargets() : mission en cours, AUCUN
   colis déjà attaché, au moins 1 h avant sa fin), car elle a pu
   expirer pendant les étapes intermédiaires (choix de l'équipe,
   choix du membre pour la Boisson protéinée). Éligibilité
   expirée → envoi annulé proprement, AVANT toute mutation : message
   clair, étape « lost » de la modale, et le colis est PERDU
   (règle du joueur, 2026-12-05 — plus de réserve où le ranger).
   Un drapeau d'envoi en cours interdit en plus toute réentrance
   (double tap pendant l'envoi) : un seul attachement, un seul
   input `colis_envoye`. */
function colisTimeAdvanceMs(colis, m) {
  switch (colis.id) {
    case "outil": return 30 * 60000;
    case "carte": return Math.round(missionDurationMs(m) * 0.15);
    case "sablier": return 2 * 3600000;
    case "ramen": return 3600000;
    case "fusee": return Math.round(missionDurationMs(m) * 0.25);
    default: return 0;
  }
}
let colisSending = false; // garde de réentrance de sendColis (double tap pendant l'envoi)
function sendColis(mid, colis, extra) {
  if (colisSending) return false; // un envoi est déjà en cours : jamais deux attachements
  const st = P.missions[mid];
  const m = MJ.missions.find(x => x.id === mid);
  if (!st || !m || !COLIS[colis.id]) return false;
  /* REVALIDATION complète de l'éligibilité, AVANT toute mutation :
     mission encore en cours, aucun colis déjà attaché (un colis
     arrivé entre-temps n'est jamais écrasé), et au moins 1 h avant
     la fin (marge de préparation du MJ, amendement n°1). Pour la
     famille Relations s'ajoutent les conditions du colis (équipe
     ≥ 2, paire-seuil des colis réservés) — revérifiées ici aussi :
     l'équipe ou la matrice ont pu changer pendant les étapes. */
  const relRefus = colisRelationsRefus(colis.id, st);
  if (st.status !== "encours" || st.colis || (st.endsAt - Date.now()) < COLIS_MIN_RESTANT_MS || relRefus) {
    // REVALIDATION échouée : le colis est PERDU (règle du joueur,
    // 2026-12-05 — la réserve n'existe plus, rien ne le conserve).
    // Aucune mutation n'a eu lieu ; la modale passe à l'étape
    // « lost », qui dit la même chose que le toast, sans détour.
    toast(relRefus && st.status === "encours" && !st.colis && (st.endsAt - Date.now()) >= COLIS_MIN_RESTANT_MS
      ? `📦 Envoi annulé : ${relRefus} Le colis est perdu.`
      : `⏳ Envoi annulé : cette équipe n'est plus éligible (mission terminée, colis déjà en route, ou retour dans moins d'1 h). Le colis est perdu.`, 4600);
    if (quizUI) {
      quizUI.mid = null;
      quizUI.lostNote = null;
      quizUI.step = "lost";
      renderQuiz();
    }
    return false;
  }
  colisSending = true;
  try {
    const def = COLIS[colis.id];
    st.colis = { id: colis.id, label: def.label, emoji: def.emoji, appliedData: {} };
    if (extra && extra.residentId) st.colis.appliedData.residentId = extra.residentId;
    const adv = colisTimeAdvanceMs(colis, m);
    if (adv) st.endsAt -= adv;
    logInput("colis_envoye", { missionId: mid, title: m.title, team: missionTeam(st), lieu: m.lieu, colisId: colis.id, endsAt: new Date(st.endsAt).toISOString() });
    if (colis.id === "proteine" && extra && extra.residentId) logInput("colis_parcours", { missionId: mid, residentId: extra.residentId });
    save(); renderBandeau();
    if (!$("#missions-overlay").classList.contains("hidden")) renderMissions();
    if (!$("#screen-home").classList.contains("hidden")) renderHome();
    if (!$("#screen-village").classList.contains("hidden")) renderVillagePanels();
    if (quizUI) {
      quizUI.doneText = `Okuba glisse ${def.emoji} <strong>${def.label}</strong> dans le sac de l'équipe « ${m.title} ».${adv ? ` La fin de la mission avance à <strong>${fmtHeureFin(st.endsAt)}</strong>.` : ""}`;
      quizUI.step = "done";
      renderQuiz();
    }
    return true;
  } finally { colisSending = false; }
}

/* ── Effets de COMPLÉTION des colis ──
   Calcul PUR (aperçu des cartes de célébration) : colisCompletionCalc
   — Potins et Baies chiffrés, lignes d'annonce. Les effets qui
   dépendent d'un tirage ou du MJ (cartes de `egaree`/`duo`, points
   de parcours de `rapport`) n'y sont PAS calculés : ils sont
   appliqués par applyColisCompletion, au moment de la récupération
   seulement (l'aperçu affiche alors la description du colis).
   Application (une seule fois, drapeau st.colisDone) :
   applyColisCompletion — appelée par les trois chemins de
   récupération (carte de célébration, carte « Pendant ton absence »,
   bascule en pleine session). Depuis la refonte 2026-12-02, il
   n'existe plus aucun effet d'affinité : aucune jauge n'est touchée
   ici. Seul input journalisé à la récupération : `colis_rapport`
   (le MJ applique les points de parcours de toute l'équipe). */
function colisCompletionCalc(mid) {
  const st = P.missions[mid];
  const m = MJ.missions.find(x => x.id === mid);
  if (!st || !m || !st.colis) return null;
  const c = st.colis;
  const out = { potins: 0, baies: 0, lines: [] };
  const head = `Colis ${c.emoji} :`;
  const hours = Math.max(1, Math.round((m.durationMinutes || 180) / 60));
  // Filet migration : un id inconnu (ancien catalogue) encore attaché
  // est traité comme un Encas partagé.
  switch (colisKnownOrEnacs(c.id)) {
    case "encas": out.potins += 10; out.lines.push(`${head} +10 Potins`); break;
    case "dessert": out.potins += 25; out.lines.push(`${head} +25 Potins`); break;
    case "piece": out.potins += hours; out.lines.push(`${head} +${hours} Potins (1 par heure de mission)`); break;
    case "aimant": { const n = Math.ceil((m.rewardPotins || 0) * 0.5); out.potins += n; out.lines.push(`${head} +${n} Potins (part Potins +50 %)`); break; }
    case "panier": out.baies += 8; out.lines.push(`${head} +8 Baies`); break;
    case "sauvages": out.baies += hours; out.lines.push(`${head} +${hours} Baies (1 par heure de mission)`); break;
    case "recolte": { const rb = missionBaies(m); if (rb > 0) { out.baies += rb; out.lines.push(`${head} +${rb} Baies (part Baies doublée)`); } else { out.baies += 5; out.lines.push(`${head} +5 Baies (aucune part Baies à doubler)`); } break; }
    case "royale": out.baies += 15; out.lines.push(`${head} +15 Baies`); break;
    case "outil": case "carte": case "sablier": case "fusee": out.lines.push(`${head} la fin de la mission avait été avancée à l'envoi`); break;
    case "ramen": out.potins += 5; out.lines.push(`${head} +5 Potins`); break;
    case "proteine": out.lines.push(`${head} +3 XP pour un membre de l'équipe (transmis au MJ)`); break;
    case "lettre": out.lines.push(`${head} la lettre est partie avec l'équipe — son retour se lira ici dès que le MJ l'aura déposé`); break;
    case "potin": out.lines.push(`${head} Okuba prépare un potin pour le retour de l'équipe`); break;
    case "photo": out.lines.push(`${head} l'équipe rapportera une photo (Galerie)`); break;
    // Famille Relations : aucun montant, aucun effet côté appli —
    // l'effet d'ambiance a été tiré et appliqué par le MJ dès
    // l'envoi ; la scène de retour (déposée pendant la mission)
    // le raconte, et se lit via le bloc retour ci-dessous.
    case "gouter": case "cadeau": case "piquenique": case "rate": case "boisson":
    case "complice": case "excuses": case "rumeur": case "photoequipe": case "mediation":
      out.lines.push(`${head} l'ambiance de l'équipe a joué pendant la mission — le retour de l'équipe le racontera`); break;
    // egaree / duo / rapport : aucun montant dans le calcul pur —
    // voir applyColisCompletion (tirage de cartes / input au MJ).
  }
  return out;
}
/* Tire jusqu'à n cartes NON possédées du set en cours et les ajoute
   à la collection (P.cards.owned) — sans toucher totalDrawn : ce
   n'est pas un tirage de booster. Renvoie les cartes obtenues
   (moins de n si le set est presque complet, [] s'il l'est). */
function drawCardsIntoCollection(n) {
  const set = bcCurrentSet();
  if (set == null) return [];
  const owned = cardsOwnedSet();
  const pool = bcSetCards(set).filter(c => !owned.has(c.id));
  const got = [];
  for (let i = 0; i < n && pool.length; i++) got.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  if (got.length) {
    if (!P.cards || typeof P.cards !== "object") P.cards = { owned: [], totalDrawn: 0 };
    if (!Array.isArray(P.cards.owned)) P.cards.owned = [];
    for (const c of got) if (!P.cards.owned.includes(c.id)) P.cards.owned.push(c.id);
  }
  return got;
}
function applyColisCompletion(mid) {
  const st = P.missions[mid];
  if (!st || !st.colis || st.colisDone) return null;
  const calc = colisCompletionCalc(mid);
  st.colisDone = true;
  if (!calc) return null;
  if (calc.potins) P.potins += calc.potins;
  if (calc.baies) P.baies = (P.baies || 0) + calc.baies;
  const cid = colisKnownOrEnacs(st.colis.id);
  if (cid === "egaree" || cid === "duo") {
    // Tirage AU MOMENT de la récupération (jamais dans l'aperçu) :
    // les cartes gagnées sont annoncées nommément ; repli +10 Baies
    // par carte manquante si le set en cours est (presque) complet.
    const want = cid === "duo" ? 2 : 1;
    const got = drawCardsIntoCollection(want);
    for (const c of got) calc.lines.push(`Colis ${st.colis.emoji} : carte gagnée — « ${c.title} » (n° ${c.num} du set ${c.set}) rejoint ta collection !`);
    const missing = want - got.length;
    if (missing > 0) { const b = missing * 10; P.baies = (P.baies || 0) + b; calc.baies += b; calc.lines.push(`Colis ${st.colis.emoji} : +${b} Baies (set complet — repli par carte manquante)`); }
  }
  if (cid === "rapport") {
    // Contrat MJ (voir INFRA.md) : UN input colis_rapport { missionId }
    // à la récupération ; le MJ applique +3 XP à
    // CHAQUE membre de l'équipe de la mission. Rien côté appli.
    logInput("colis_rapport", { missionId: mid });
    calc.lines.push(`Colis ${st.colis.emoji} : +3 XP pour chaque membre de l'équipe (transmis au MJ)`);
  }
  return calc;
}
/* Bloc « colis » des cartes de célébration : l'aperçu du bonus (avant
   récupération) et, si le MJ a déjà déposé la scène de retour de
   cette mission (préparée pendant la mission, amendement n°2), le
   bouton « Lire le retour » (lettre) ou le texte du potin. */
function colisCelebHTML(mid) {
  const st = P.missions[mid];
  if (!st) return "";
  let html = "";
  if (st.colis && !st.colisDone) {
    const calc = colisCompletionCalc(mid);
    if (calc && calc.lines.length) html += calc.lines.map(l => `<p class="celeb-colis">${l}</p>`).join("");
    else if (calc) { // egaree / duo / rapport : l'effet se joue à la récupération — l'aperçu annonce l'intention (description du colis)
      const def = COLIS[colisKnownOrEnacs(st.colis.id)];
      if (def) html += `<p class="celeb-colis">Colis ${st.colis.emoji} : ${def.desc}</p>`;
    }
  }
  const sc = returnScenesAll().find(s => s.missionId === mid);
  if (sc) {
    if (sc.kind === "lettre" && sc.script) html += `<button class="buy-btn celeb-return" data-return-play="${sc.id}">💌 Lire le retour de l'équipe</button>`;
    else if (sc.kind === "potin" && sc.text) html += `<p class="celeb-potin">🗞️ <strong>Potin d'Okuba :</strong> ${sc.text}</p>${sc.watched ? "" : `<button class="buy-btn celeb-return" data-potin-read="${sc.id}">C'est noté</button>`}`;
  }
  return html;
}

/* ── Scènes de retour (colis lettre / potin) ──
   Écrites par le MJ dans P.returnScenes pendant la mission ; l'appli
   les affiche (lecteur VN pour les lettres, texte direct pour les
   potins) et pose le drapeau watched. Encart d'accueil « Un retour à
   lire » pour celles qui arrivent après la récupération. */
function returnScenesAll() { return (P && Array.isArray(P.returnScenes)) ? P.returnScenes : []; }
function renderReturnCard() {
  const card = $("#home-return-card");
  if (!card || !P) return;
  const unread = returnScenesAll().filter(s => !s.watched);
  if (!unread.length) { card.classList.add("hidden"); card.innerHTML = ""; return; }
  const s0 = unread[0];
  const m = MJ.missions.find(x => x.id === s0.missionId);
  if (s0.kind === "potin") {
    card.innerHTML = `
      <span class="aa-emoji">🗞️</span>
      <span class="aa-text"><strong>Un potin d'Okuba</strong><small>${s0.text || ""}</small></span>
      <button class="action-btn aa-btn" data-potin-read="${s0.id}">C'est noté</button>`;
  } else {
    card.innerHTML = `
      <span class="aa-emoji">💌</span>
      <span class="aa-text"><strong>${unread.length > 1 ? `${unread.length} retours à lire` : "Un retour à lire"}</strong><small>« ${s0.title || (m ? m.title : "Mission")} » — l'équipe a quelque chose à raconter</small></span>
      <button class="action-btn aa-btn" data-return-play="${s0.id}">Lire le retour</button>`;
  }
  card.classList.remove("hidden");
  card.querySelectorAll("[data-return-play]").forEach(b => b.addEventListener("click", () => playReturnScene(b.dataset.returnPlay)));
  card.querySelectorAll("[data-potin-read]").forEach(b => b.addEventListener("click", () => markPotinRead(b.dataset.potinRead)));
}
function markPotinRead(id) {
  const sc = returnScenesAll().find(s => s.id === id);
  if (sc && !sc.watched) { sc.watched = true; save(); }
  renderHome();
}
function playReturnScene(id) {
  const sc = returnScenesAll().find(s => s.id === id);
  if (!sc || !sc.script) return;
  currentPlay = { kind: "return", sceneId: id };
  setAparteEventMode(false);
  const lines = [{ speaker: "narrateur", text: `Retour de mission — « ${sc.title || "Sans titre"} »` }, ...sceneLines(sc.script)];
  const phLine = linkedScenePhotoLine(sc); // générique : photo liée éventuelle, en dernier panneau
  if (phLine) lines.push(phLine);
  apPlayer.play(lines, {});
}

/* ── Carte « Un 6e Pokémon vient d'arriver » (DÉPART / PLAFOND 5
   PAR TYPE, 2026-12-03 — refonte « Départ + lettres ») ──────────
   Affichée sur l'accueil, SOUS les deux cadres fixes (conteneur
   créé dynamiquement dans la zone des éléments dynamiques),
   UNIQUEMENT quand MJ.pendingReserveChoice est non nul (nom de
   champ conservé : le guetteur en vigueur le pose ainsi). Elle
   liste les 6 désignables — nouvel arrivant ET ambassadeurs
   compris, dit explicitement — ; un tap sur un Pokémon ouvre une
   confirmation INLINE en deux temps (« X va quitter le village ? »
   → Confirmer/Annuler) ; la confirmation émet l'input
   `reserve_choice { axis, residentId }` dans player_inputs (même
   mécanique que les autres inputs joueur : logInput) et pose le
   filet anti-réémission P.reserveChoiceSent (l'ancien input de
   retour par échange a été SUPPRIMÉ par la refonte).
   AUCUNE bascule d'affichage optimiste du statut : seul le MJ
   applique le départ (statut « parti » + scène d'échange livrée
   dans P.readyDepartures). */
let departChoiceConfirmId = null; // candidat en attente de confirmation (départ)
function ensureDepartChoiceContainer() {
  let el = $("#home-depart-choice-card");
  if (el) return el;
  el = document.createElement("div");
  el.id = "home-depart-choice-card";
  el.className = "home-aparte-card home-depart-choice-card hidden";
  el.setAttribute("aria-label", "Choix de départ du village");
  const anchor = $("#home-reserve-card") || $("#home-event-banner");
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(el, anchor.nextSibling);
  else { const home = $("#screen-home"); if (home) home.appendChild(el); }
  return el;
}
function emitDepartChoice(residentId) {
  const pend = MJ && MJ.pendingReserveChoice;
  if (!pend) return;
  if (P.reserveChoiceSent && P.reserveChoiceSent.axis === pend.axis && P.reserveChoiceSent.residentId === residentId) {
    toast("🏡 Ton choix a déjà été transmis à Okuba — le MJ l'appliquera à son prochain passage. Aucune urgence !");
    return;
  }
  P.reserveChoiceSent = { axis: pend.axis, residentId, at: new Date().toISOString() };
  P.departAnnounced = { axis: pend.axis, residentId, at: new Date().toISOString() };
  logInput("reserve_choice", { axis: pend.axis, residentId });
  save();
  departChoiceConfirmId = null;
  renderHome();
  const r = residentById(residentId);
  toast(`🏡 Choix transmis à Okuba : ${r ? r.name : "le Pokémon choisi"} quittera le village dès que le MJ l'aura appliqué. Rien ne bouge avant, et il restera au Registre pour toujours.`, 5600);
}
function renderDepartChoiceCard() {
  if (!P || !MJ) return;
  const card = ensureDepartChoiceContainer();
  const pend = MJ.pendingReserveChoice;
  if (!pend) {
    card.classList.add("hidden"); card.innerHTML = "";
    departChoiceConfirmId = null;
    return;
  }
  const cands = pend.candidateIds.map(residentById).filter(Boolean);
  const arrived = residentById(pend.arrivedId);
  const sent = (P.reserveChoiceSent && P.reserveChoiceSent.axis === pend.axis) ? P.reserveChoiceSent : null;
  const candBtn = r => `<button class="depart-cand" data-depart-cand="${r.id}"><img src="${villageSprite(r.dex)}" alt=""><span class="depart-cand-name">${r.name}</span><small>${r.species}${r.id === pend.arrivedId ? " · nouvel arrivant" : ""}${(r.arrivedNote || "").includes("Ambassadeur") ? " · ambassadeur" : ""}</small></button>`;
  let confirmHTML = "";
  if (sent) {
    const sr = residentById(sent.residentId);
    confirmHTML = `<p class="depart-sent">✓ Ton choix a été transmis à Okuba${sr ? ` : <strong>${sr.name}</strong> quittera le village` : ""}. Le MJ l'appliquera à son prochain passage — aucune urgence, rien ne bougera avant.</p>`;
  } else if (departChoiceConfirmId) {
    const cr = residentById(departChoiceConfirmId);
    confirmHTML = `<div class="depart-confirm"><p><strong>${cr ? cr.name : ""}</strong> va quitter le village ? Il restera au Registre pour toujours, et ses lettres arriveront à la boîte aux lettres.</p><div class="depart-confirm-btns"><button class="action-btn aa-btn" data-depart-confirm="1">Confirmer</button><button class="action-btn aa-btn" data-depart-cancel="1">Annuler</button></div></div>`;
  }
  card.innerHTML = `
    <div class="depart-choice-head"><span class="aa-emoji">🏡</span><strong class="depart-choice-title">Un 6e Pokémon de type ${axisLabelOf(pend.axis)} vient d'arriver</strong></div>
    <p class="depart-choice-note">${arrived ? `<strong>${arrived.name}</strong> vient d'arriver` : "Un nouvel arrivant vient d'arriver"} : le village compte maintenant ${cands.length} résidents de type ${axisLabelOf(pend.axis)}, pour un plafond de 5. Choisis lequel des ${cands.length} va quitter le village — le nouvel arrivant comme les ambassadeurs peuvent être désignés. Personne ne partira tant que tu n'auras pas confirmé, et il n'y a aucune urgence.</p>
    <div class="depart-cands">${cands.map(candBtn).join("")}</div>
    ${confirmHTML}`;
  card.classList.remove("hidden");
  card.querySelectorAll("[data-depart-cand]").forEach(b => b.addEventListener("click", () => {
    departChoiceConfirmId = b.dataset.departCand;
    renderDepartChoiceCard();
  }));
  const cf = card.querySelector("[data-depart-confirm]");
  if (cf) cf.addEventListener("click", () => emitDepartChoice(departChoiceConfirmId));
  const cx = card.querySelector("[data-depart-cancel]");
  if (cx) cx.addEventListener("click", () => { departChoiceConfirmId = null; renderDepartChoiceCard(); });
}

/* ── SCÈNE D'ÉCHANGE + MOT DE CONFIRMATION (2026-12-03) ────────
   Quand le MJ applique un départ, le guetteur livre une scène
   d'échange dans P.readyDepartures : arrivée du nouveau, départ
   de l'ancien (ou départ immédiat du nouvel arrivant si
   newcomerLeft). Carte d'accueil « Un échange au village » (sous
   les deux bannières fixes) → lecteur VN existant (même mécanisme
   que les visites/apartés : speakers résidents + okuba). Le
   confirmText (petit mot nommant arrivée et départ) s'affiche en
   panneau de fin de scène (comme les panneaux cadeau des visites)
   ET en texte de la carte dans le cas sans scène (newcomerLeft,
   avant son « J'ai lu »). Rejeu : depuis les ARCHIVES depuis
   l'épuration de l'accueil (2026-12-06), tant que la scène n'est
   pas archivée par le guetteur (même garde readyEntryArchived
   que visites/fêtes). */
function departurePrete() {
  return (P.readyDepartures || []).find(d => d && !d.watched) || null;
}
/* Une entrée d'échange a-t-elle une SCÈNE jouable ? Cas
   newcomerLeft (amendement joueur 2026-12-03) : le nouvel arrivant
   repart aussitôt — il n'a jamais habité le village, donc NI scène
   NI lettres ; le guetteur peut livrer l'entrée avec le seul
   confirmText, sans script. */
function departureHasScript(entry) {
  if (!entry) return false;
  const lines = Array.isArray(entry.script) ? entry.script : (entry.script && entry.script.lines);
  return Array.isArray(lines) && lines.length > 0;
}
function ensureDepartureContainer() {
  let el = $("#home-departure-card");
  if (el) return el;
  el = document.createElement("div");
  el.id = "home-departure-card";
  el.className = "home-aparte-card home-departure-card hidden";
  el.setAttribute("aria-label", "Échange au village");
  const anchor = $("#home-visite-card") || $("#home-return-card") || $("#home-reserve-card");
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(el, anchor.nextSibling);
  else { const home = $("#screen-home"); if (home) home.appendChild(el); }
  return el;
}
/* FLUX EN DEUX ÉTATS (amendement joueur 2026-12-03) — tout est
   piloté par les données, aucun geste intermédiaire requis :
   (a) choix émis (P.departAnnounced posé à l'émission) et scène
       pas encore livrée → carte « Départ annoncé », état en
       préparation, AUCUN bouton de scène ;
   (b) entrée readyDepartures livrée → l'annonce est soldée
       (effacée ici même si l'adoption ne l'a pas fait) et la carte
       passe en état prêt : bouton « Assister au départ » (scène
       avec script) — ou, cas newcomerLeft sans script, le petit
       mot affiché DIRECTEMENT sur la carte, sans bouton de scène.
   Après visionnage (ou après le « J'ai lu » du cas sans scène),
   la carte DISPARAÎT (épuration de l'accueil, 2026-12-06) ; un
   souvenir « depart » est posé dans P.watched pour les Archives. */
function renderDepartureCard() {
  if (!P || !MJ) return;
  const card = ensureDepartureContainer();
  // Solde local de l'annonce dès que l'entrée correspondante est là.
  if (P.departAnnounced && P.departAnnounced.residentId &&
      (P.readyDepartures || []).some(d => d && d.departedId === P.departAnnounced.residentId)) {
    P.departAnnounced = null; save();
  }
  const d = departurePrete();
  if (d) {
    if (!departureHasScript(d)) {
      // newcomerLeft sans scène : le petit mot, directement, et un
      // simple accusé de lecture — jamais de bouton de scène.
      card.innerHTML = `
    <span class="aa-emoji">🔄</span>
    <span class="aa-text"><strong>Un échange au village</strong><small>${d.confirmText || "Le nouvel arrivant a décidé de repartir."}</small></span>
    <button class="action-btn aa-btn" id="btn-note-departure">J'ai lu</button>`;
      card.classList.remove("hidden");
      card.querySelector("#btn-note-departure").addEventListener("click", () => {
        d.watched = true;
        // Souvenir d'Archives (2026-12-06) : même sans scène, la
        // trace de l'échange reste consultable dans les Archives.
        if (!P.watched.some(w => w.scriptId === d.id)) {
          P.watched.push({ scriptId: d.id, title: "Un échange au village", date: new Date().toISOString(), depart: true });
        }
        save(); renderHome();
      });
      return;
    }
    card.innerHTML = `
    <span class="aa-emoji">🔄</span>
    <span class="aa-text"><strong>Un échange au village</strong><small>Un habitant est arrivé, un autre est parti — Okuba a tout noté.</small></span>
    <button class="action-btn aa-btn" id="btn-start-departure">Assister au départ</button>`;
    card.classList.remove("hidden");
    card.querySelector("#btn-start-departure").addEventListener("click", () => playDeparture(d.id));
    return;
  }
  if (P.departAnnounced && P.departAnnounced.residentId) {
    const who = residentById(P.departAnnounced.residentId);
    card.innerHTML = `
    <span class="aa-emoji">🏡</span>
    <span class="aa-text"><strong>Départ annoncé</strong><small>${who ? `<strong>${who.name}</strong> quittera le village` : "Un habitant quittera le village"} — Okuba prépare l'échange, la scène du départ arrivera ici dès qu'elle sera prête.</small></span>`;
    card.classList.remove("hidden");
    return;
  }
  /* ÉPURATION DE L'ACCUEIL (décision du joueur, 2026-12-06) :
     un échange LU ne laisse plus aucune carte sur l'accueil —
     l'ancien état « confirmText + Revoir la scène » a disparu ;
     le confirmText reste le panneau de fin de la scène, et la
     relecture se fait depuis les Archives (souvenir « depart »
     posé à la lecture, rejeu replayAparte → playDeparture). */
  card.classList.add("hidden"); card.innerHTML = "";
}
function departureConfirmLine(entry) {
  if (!entry || !entry.confirmText) return null;
  return { speaker: "narrateur", text: entry.confirmText };
}
function playDeparture(id) {
  const entry = (P.readyDepartures || []).find(d => d && d.id === id);
  if (!entry) return;
  if (readyEntryArchived(entry)) { toast("🗄 Cette scène a été archivée — seul son souvenir reste."); return; }
  currentPlay = { kind: "departure", id };
  setAparteEventMode(false);
  const lines = Array.isArray(entry.script) ? entry.script : (entry.script && entry.script.lines) || [];
  const sc = { title: (entry.script && entry.script.title) || "Un échange au village", lines, pair: entry.script && entry.script.pair };
  playScriptObject(sc, "Un échange au village", [departureConfirmLine(entry)].filter(Boolean), "Échange au village");
}

/* ── SCÈNES D'INTRODUCTION DES ARRIVÉES (2026-12-05) ──────────
   Demande du joueur : chaque arrivée — jauge franchie ou
   ambassadeur de Grand Chantier — est introduite par une scène
   d'accueil DANS L'APPLI (avant, seule l'annonce du fil faisait
   office de présentation, et Bulbizarre n'en a pas eu). Le
   guetteur dépose la scène dans P.readyArrivals à la livraison
   de l'arrivée ; la carte d'accueil ci-dessous la propose tant
   qu'elle n'est pas regardée, puis DISPARAÎT (épuration de
   l'accueil, 2026-12-06 — rejeu depuis les Archives seulement). */
function arrivalPrete() {
  return (P.readyArrivals || []).find(a => a && !a.watched && !readyEntryArchived(a)) || null;
}
/* ── JAUGE PLEINE — BANDEAU PERSISTANT D'ACCUEIL (demande du joueur,
   2026-12-20) : dès qu'une jauge d'axe est pleine, l'accueil annonce
   qu'un nouveau Pokémon va arriver, et le message RESTE affiché tant
   que l'arrivée n'a pas eu lieu. Deux cas couverts :
   (a) franchissement côté appli : addGauge a déjà soustrait le seuil
       et posé arrivalsPending > 0 — l'arrivée attend le guetteur ;
   (b) points crédités par le MJ (jugements) : la jauge lue dans
       l'état partagé est encore >= au seuil.
   Le bandeau disparaît tout seul quand l'arrivée est effective :
   arrivalsPending repasse à 0 (fusion du guetteur à l'arrivée) et la
   jauge retombe sous le seuil ; si la scène d'accueil est déjà là,
   c'est la carte « Un nouvel habitant est arrivé ! » qui prend le
   relais (le bandeau se masque pour ne pas faire doublon).
   Message volontairement GÉNÉRIQUE : aucun axe, aucune espèce,
   aucun indice sur l'arrivant. ── */
function jaugePleineEnAttente() {
  if (!P || !MJ || !MJ.gauges) return false;
  if ((P.arrivalsPending || 0) > 0) return true;
  for (const axis of Object.keys(MJ.gauges)) {
    const g = MJ.gauges[axis];
    if (g && typeof g.seuil === "number" && typeof (P.gauges || {})[axis] === "number" && P.gauges[axis] >= g.seuil) return true;
  }
  return false;
}
function ensureArrivalSoonContainer() {
  let el = $("#home-arrival-soon-card");
  if (el) return el;
  el = document.createElement("div");
  el.id = "home-arrival-soon-card";
  el.className = "home-aparte-card home-arrival-soon-card hidden";
  el.setAttribute("aria-label", "Arrivée prochaine au village");
  const anchor = $("#home-arrival-card") || $("#home-departure-card") || $("#home-visite-card") || $("#home-return-card") || $("#home-reserve-card");
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(el, anchor);
  else { const home = $("#screen-home"); if (home) home.appendChild(el); }
  return el;
}
function renderArrivalSoonCard() {
  if (!P || !MJ) return;
  const card = ensureArrivalSoonContainer();
  if (jaugePleineEnAttente() && !arrivalPrete()) {
    card.innerHTML = `
    <span class="aa-emoji">✨</span>
    <span class="aa-text"><strong>Un nouveau Pokémon va arriver !</strong><small>Une jauge du village est pleine — le nouvel habitant est en route. Le MJ annoncera son arrivée très bientôt.</small></span>`;
    card.classList.remove("hidden");
    return;
  }
  card.classList.add("hidden"); card.innerHTML = "";
}
function ensureArrivalContainer() {
  let el = $("#home-arrival-card");
  if (el) return el;
  el = document.createElement("div");
  el.id = "home-arrival-card";
  el.className = "home-aparte-card home-arrival-card hidden";
  el.setAttribute("aria-label", "Arrivée au village");
  const anchor = $("#home-departure-card") || $("#home-visite-card") || $("#home-return-card") || $("#home-reserve-card");
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(el, anchor.nextSibling);
  else { const home = $("#screen-home"); if (home) home.appendChild(el); }
  return el;
}
function renderArrivalCard() {
  if (!P || !MJ) return;
  const card = ensureArrivalContainer();
  const a = arrivalPrete();
  if (a) {
    card.innerHTML = `
    <span class="aa-emoji">🌱</span>
    <span class="aa-text"><strong>Un nouvel habitant est arrivé !</strong><small><strong>${a.residentName || "Un Pokémon"}</strong> a rejoint le village — Okuba te le présente.</small></span>
    <button class="action-btn aa-btn" id="btn-start-arrival">Faire sa connaissance</button>`;
    card.classList.remove("hidden");
    card.querySelector("#btn-start-arrival").addEventListener("click", () => playArrival(a.id));
    return;
  }
  /* ÉPURATION DE L'ACCUEIL (décision du joueur, 2026-12-06 :
     « Efface après lecture, si on veut relire on peut aller dans
     les archives ») : une scène d'arrivée REGARDÉE ne laisse plus
     AUCUNE carte sur l'accueil — l'ancien bouton « Revoir la
     rencontre » (et son délai de 24 h) a disparu ; la relecture
     reste possible depuis les Archives (replayAparte → playArrival). */
  card.classList.add("hidden"); card.innerHTML = "";
}
function playArrival(id) {
  const entry = (P.readyArrivals || []).find(a => a && a.id === id);
  if (!entry) return;
  if (readyEntryArchived(entry)) { toast("🗄 Cette scène a été archivée — seul son souvenir reste."); return; }
  currentPlay = { kind: "arrival", id };
  setAparteEventMode(false);
  const lines = Array.isArray(entry.script) ? entry.script : (entry.script && entry.script.lines) || [];
  const sc = { title: (entry.script && entry.script.title) || entry.title || "Arrivée au village", lines, pair: entry.script && entry.script.pair };
  playScriptObject(sc, "Arrivée au village", null, "Arrivée au village");
}

/* ── SCÈNES DE CHOIX D'EMBRANCHEMENT D'ÉVOLUTION (2026-12-29) ──
   Décision du joueur : l'embranchement d'une évolution (Ortide →
   Rafflesia ou Joliflor ; Tarsal/Kirlia → Gardevoir ou Gallame)
   se choisit DANS L'APPLI, plus en chat. Quand le résident a
   dépassé la moitié des XP requis pour son jalon, le guetteur
   dépose une scène dans P.readyBranchChoices : petit dialogue
   Okuba ↔ le Pokémon, terminé par le panneau de choix du lecteur
   VN (script.choix, même mécanique que les apartés à choix) ; le
   choix est journalisé (input branch_choice) et posé en
   choixFait sur l'entrée — le MJ prépare ensuite le kit
   d'évolution avec l'embranchement choisi. Carte d'accueil tant
   que la scène n'est pas regardée ; rejeu depuis les Archives
   (la branche déjà choisie est rejouée, sans reposer la question
   ni réémettre l'input). */
function branchChoicePrete() {
  return (P.readyBranchChoices || []).find(b => b && !b.watched && !readyEntryArchived(b)) || null;
}
function ensureBranchContainer() {
  let el = $("#home-branch-card");
  if (el) return el;
  el = document.createElement("div");
  el.id = "home-branch-card";
  el.className = "home-aparte-card home-branch-card hidden";
  el.setAttribute("aria-label", "Choix d'évolution à faire");
  const anchor = $("#home-scene-card") || $("#home-arrival-card") || $("#home-visite-card") || $("#home-return-card");
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(el, anchor.nextSibling);
  else { const home = $("#screen-home"); if (home) home.appendChild(el); }
  return el;
}
function renderBranchCard() {
  if (!P || !MJ) return;
  const card = ensureBranchContainer();
  const b = branchChoicePrete();
  if (!b) { card.classList.add("hidden"); card.innerHTML = ""; return; }
  card.innerHTML = `
    <span class="aa-emoji">🌟</span>
    <span class="aa-text"><strong>🌟 ${b.residentName || "Un Pokémon"} approche d'une évolution…</strong><small>Okuba voudrait en parler avec ${b.residentName || "lui"} — et ce sera à toi de choisir sa voie.</small></span>
    <button class="action-btn aa-btn" id="btn-start-branch">Écouter</button>`;
  card.classList.remove("hidden");
  card.querySelector("#btn-start-branch").addEventListener("click", () => playBranchChoice(b.id));
}
function playBranchChoice(id) {
  const entry = (P.readyBranchChoices || []).find(b => b && b.id === id);
  if (!entry) return;
  if (readyEntryArchived(entry)) { toast("🗄 Cette scène a été archivée — seul son souvenir reste."); return; }
  currentPlay = { kind: "branch", id };
  setAparteEventMode(false);
  const choix = (entry.script && !Array.isArray(entry.script) && entry.script.choix && Array.isArray(entry.script.choix.options) && entry.script.choix.options.length) ? entry.script.choix : null;
  if (choix) {
    const deja = choix.options.find(o => o && o.id === entry.choixFait) || null;
    if (deja) {
      const fins = [{ speaker: "narrateur", text: `🌟 Choix déjà fait : ${deja.label}. Quand toutes les conditions seront réunies, l'évolution suivra cette voie — Okuba préparera la cérémonie.` }];
      playScriptObject(entry.script, entry.title || "Choix d'évolution", fins, "Évolution", undefined, undefined, Array.isArray(deja.lignes) ? deja.lignes : []);
    } else {
      const choixLine = { speaker: "choix", text: (typeof choix.texte === "string" && choix.texte) ? choix.texte : "Quelle voie choisir ?", branchSceneId: entry.id,
        options: choix.options.filter(o => o && o.id && o.label).map(o => ({ id: o.id, label: o.label, evolvesToDex: o.evolvesToDex || null, lignes: Array.isArray(o.lignes) ? o.lignes : [] })) };
      playScriptObject(entry.script, entry.title || "Choix d'évolution", null, "Évolution", undefined, undefined, [choixLine]);
    }
    return;
  }
  playScriptObject(entry.script, entry.title || "Choix d'évolution", null, "Évolution");
}

/* ── SCÈNES LIBRES (2026-12-06) ───────────────────────────────
   Mécanisme générique calqué sur readyArrivals/readyBilans pour
   les scènes qui ne relèvent d'aucune mécanique dédiée : scène
   d'INTRODUCTION du village et scène TUTORIEL (déposées une fois
   dans P.readyScenes par le MJ — ids « intro-premier-tampon » et
   « tutoriel-tour-des-ecrans »), et toute scène spéciale future.
   Entrée : {id, title, kindLabel, script:{title, lines, okubaSet?,
   frozenCast?}, readyAt, watched, keepOnHome?}. Carte d'accueil
   tant qu'une entrée n'est pas regardée ; à la fin de la lecture,
   watched=true + souvenir P.watched {scene: true} — et la carte
   DISPARAÎT (épuration de l'accueil, décision du joueur du
   2026-12-06). Rejeu depuis les Archives (ruban « 🎬 Scène ») et,
   pour l'intro, par le bouton du bas « Revoir la scène
   d'ouverture ». (L'exception `keepOnHome` — carte de rejeu
   permanente de l'intro sur l'accueil — a été RÉVOQUÉE par le
   joueur le 2026-12-06 au soir : la carte encombrait et faisait
   doublon ; le champ reste présent sur l'entrée mais n'a plus
   aucun effet.) Le script peut porter `okubaSet`
   ("classique" | "sport") — voir OKUBA_SETS —, `frozenCast`
   (sprites figés des présentateurs — voir sceneFrozenCast) et
   ses lignes des champs `bg` (fond de scène) : voir le lecteur. */
function sceneLibrePrete() {
  return (P.readyScenes || []).find(s => s && !s.watched && !readyEntryArchived(s)) || null;
}
function ensureSceneContainer() {
  let el = $("#home-scene-card");
  if (el) return el;
  el = document.createElement("div");
  el.id = "home-scene-card";
  el.className = "home-aparte-card home-scene-card hidden";
  el.setAttribute("aria-label", "Scène à regarder");
  const anchor = $("#home-arrival-card") || $("#home-departure-card") || $("#home-visite-card") || $("#home-return-card") || $("#home-reserve-card");
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(el, anchor.nextSibling);
  else { const home = $("#screen-home"); if (home) home.appendChild(el); }
  return el;
}
function renderSceneCard() {
  if (!P || !MJ) return;
  const card = ensureSceneContainer();
  const s = sceneLibrePrete();
  if (!s) { card.classList.add("hidden"); card.innerHTML = ""; return; }
  card.innerHTML = `
    <span class="aa-emoji">🎬</span>
    <span class="aa-text"><strong>${s.title || "Une scène t'attend"}</strong><small>${s.kindLabel || "Scène"} — Okuba t'attend pour te la montrer.</small></span>
    <button class="action-btn aa-btn" id="btn-start-scene">Regarder</button>`;
  card.classList.remove("hidden");
  card.querySelector("#btn-start-scene").addEventListener("click", () => playScene(s.id));
}
function playScene(id) {
  const entry = (P.readyScenes || []).find(s => s && s.id === id);
  if (!entry) return;
  if (readyEntryArchived(entry)) { toast("🗄 Cette scène a été archivée — seul son souvenir reste."); return; }
  currentPlay = { kind: "scene", id };
  setAparteEventMode(false);
  const lines = Array.isArray(entry.script) ? entry.script : (entry.script && entry.script.lines) || [];
  const sc = { title: (entry.script && entry.script.title) || entry.title || "Scène", lines, pair: entry.script && entry.script.pair, okubaSet: entry.script && entry.script.okubaSet, frozenCast: entry.script && entry.script.frozenCast };
  playScriptObject(sc, entry.title || "Scène", null, entry.kindLabel || "Scène");
}

/* ── BILAN HEBDOMADAIRE (2026-12-05) ─────────────────────────
   Rapport « façon Pokémon Sleep » déposé chaque lundi par le
   guetteur dans P.readyBilans : scène VN d'Élise (corps &
   habitudes) et Romain (social & moral), de l'Institut Sommeil
   & Vie, avec la courbe de poids affichée DANS la scène (lignes
   de speaker « courbe », voir le lecteur). SIGNAL (décision du
   joueur, 2026-12-05 au soir) : le STAND de l'Institut sur la
   place du village, à gauche de la Pointeuse (voir BILAN_STAND
   et drawVillage) — présent seulement tant qu'un bilan n'est
   pas regardé, il disparaît dès la lecture faite ; l'ancienne
   carte d'accueil « Ton bilan de la semaine est prêt » est
   SUPPRIMÉE. Après visionnage, le bilan vit dans les Archives,
   section « Carnet de santé », et l'encadré « Focus de la
   semaine » reste sur l'accueil. Aucune récompense : l'appli
   ne pose que le drapeau watched (même patron que les
   arrivées). */
/* Le bilan que le stand annonce : le non regardé LE PLUS RÉCENT
   (tri par readyAt), ou null — le stand n'existe que pour lui. */
function bilanStandEntry() {
  const list = (P.readyBilans || []).filter(b => b && !b.watched && !readyEntryArchived(b));
  if (!list.length) return null;
  return list.slice().sort((a, b) => String(a.readyAt || "").localeCompare(String(b.readyAt || ""))).pop();
}
/* Hit-test du stand Bilan (même patron qu'okubaAt). Priorité des
   touchers du village : Pokémon en balade, puis Okuba, puis le
   stand, puis les zones de bâtiments — le stand est posé sur la
   place, dans la zone tactile élargie de la Pointeuse, il doit
   donc être testé AVANT zoneAt. Aucun bilan en attente (ou image
   pas encore chargée) → false, le toucher suit son cours normal. */
function standBilanAt(cx, cy) {
  if (!bilanStandEntry()) return false;
  const r = bilanStandRect();
  if (!r) return false;
  const { px, py } = canvasPoint(cx, cy);
  return px >= r.x0 - 6 && px <= r.x1 + 6 && py >= r.y0 - 6 && py <= r.y1 + 10;
}
/* Le bilan le plus récent (regardé ou non) : tri par readyAt
   (repli : ordre du tableau). Sert à l'encadré « Focus ». */
function bilanRecent() {
  const list = (P.readyBilans || []).filter(b => b && b.id);
  if (!list.length) return null;
  return list.slice().sort((a, b) => String(a.readyAt || "").localeCompare(String(b.readyAt || ""))).pop();
}
function ensureBilanFocusContainer() {
  let el = $("#home-bilan-focus");
  if (el) return el;
  el = document.createElement("div");
  el.id = "home-bilan-focus";
  el.className = "home-bilan-focus hidden";
  el.setAttribute("aria-label", "Focus de la semaine");
  const anchor = $("#home-arrival-card") || $("#home-departure-card") || $("#home-visite-card") || $("#home-return-card") || $("#home-reserve-card");
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(el, anchor.nextSibling);
  else { const home = $("#screen-home"); if (home) home.appendChild(el); }
  return el;
}
/* ENCADRÉ « Focus de la semaine » (forme validée, APERCU-1) :
   sur l'accueil, il liste les deux focus (santé + social) du
   bilan LE PLUS RÉCENT, jusqu'au bilan suivant — c'est le
   RÉSULTAT du dernier bilan, pas un signal (le signal, c'est
   le stand sur la place). Aucun bilan (ou bilan sans champ
   focus) → aucun encadré. */
function renderBilanFocus() {
  if (!P || !MJ) return;
  const box = ensureBilanFocusContainer();
  const b = bilanRecent();
  const f = b && b.focus;
  if (!f || (!f.sante && !f.social)) { box.classList.add("hidden"); box.innerHTML = ""; return; }
  box.innerHTML = `
    <div class="bilan-focus-title">✨ Focus de la semaine</div>
    ${f.sante ? `<p class="bilan-focus-item"><span class="bilan-focus-check" aria-hidden="true">✓</span><span>${f.sante}</span></p>` : ""}
    ${f.social ? `<p class="bilan-focus-item"><span class="bilan-focus-check" aria-hidden="true">✓</span><span>${f.social}</span></p>` : ""}`;
  box.classList.remove("hidden");
}
function playBilan(id) {
  const entry = (P.readyBilans || []).find(b => b && b.id === id);
  if (!entry) return;
  if (readyEntryArchived(entry)) { toast("🗄 Ce bilan a été archivé — seul son souvenir reste."); return; }
  currentPlay = { kind: "bilan", id, firstView: !entry.watched };
  setAparteEventMode(false);
  // La courbe transite par la variable de scène sceneChart
  // (consultée par le lecteur sur les lignes « courbe ») ; sans
  // points exploitables, elle vaut null et ces lignes sont
  // sautées en silence à la lecture.
  sceneChart = (entry.chart && Array.isArray(entry.chart.points) && entry.chart.points.length) ? entry.chart : null;
  const lines = Array.isArray(entry.script) ? entry.script : (entry.script && entry.script.lines) || [];
  const sc = { title: (entry.script && entry.script.title) || entry.title || "Bilan de la semaine", lines, pair: entry.script && entry.script.pair };
  playScriptObject(sc, "Bilan de la semaine", null, "Bilan hebdomadaire", false, true);
  // Fond de scène « bureau de l'Institut » (forme validée) :
  // appliqué seulement si le fichier existe (lot d'assets séparé) ;
  // sinon le fond de scène habituel reste. playScriptObject a
  // masqué le calque juste avant — on le réaffiche à l'arrivée de
  // l'image, si la lecture en cours est toujours ce bilan.
  const bgProbe = new Image();
  bgProbe.onload = () => {
    const bgEl = document.getElementById("ap-bg");
    if (bgEl && currentPlay && currentPlay.kind === "bilan" && currentPlay.id === id) bgEl.classList.remove("hidden");
  };
  bgProbe.src = "assets/bilan/bureau-institut.webp";
}

/* ── QUESTIONNAIRE DE FIN DE BILAN (validé par le joueur le
   2026-12-05, spec § « Questionnaire de fin de bilan ») ─────────
   Après la dernière ligne du script d'un bilan lu pour la
   PREMIÈRE fois (playBilan, firstView), le lecteur enchaîne sur
   six questions FIXES présentées par Romain, sur un ton
   conversationnel — jamais formulées comme un questionnaire de
   santé mentale, aucun vocabulaire clinique. Réponses UNIQUEMENT
   par touches (aucun champ de saisie), une question à la fois,
   avancement automatique au toucher. Le questionnaire est
   skippable d'un coup (« Passer », visible dès l'introduction,
   sans pénalité ni remarque, ni avant ni après). À la complétion,
   l'appli écrit dans l'entrée readyBilans : answers = { humeur,
   energie, sommeil, stress, entourage, japonais } (les LIBELLÉS
   choisis) ; si skip : answers = "skip". L'écriture passe par
   save(), le chemin de sauvegarde habituel (même mécanisme que
   toutes les écritures de P) ; le guetteur ne réécrit jamais ce
   champ (règles MJ : answers posé à null au dépôt, jamais modifié
   ensuite par le MJ).
   CLÔTURE — les trois chemins marquent le bilan watched, posent
   P.watched { bilan: true }, affichent le toast du Carnet de
   santé et ferment le lecteur proprement :
   (a) réponses complètes → answers = l'objet des 6 libellés ;
   (b) skip → answers = "skip" ;
   (c) fermeture du lecteur EN COURS de questionnaire (bouton
       Fermer) → answers RESTE null : le joueur n'a ni répondu ni
       explicitement passé — null est l'état « pas de réponses »
       déjà prévu par les règles MJ (aucun écho dans les bilans
       suivants, aucune remarque), exactement comme "skip" de ce
       point de vue, sans inventer un skip qu'il n'a pas choisi.
       Le bilan n'est jamais bloqué non-watched et le
       questionnaire ne réapparaît pas au rejeu (firstView faux
       dès que watched est posé).
   Au REJEU depuis le Carnet de santé : AUCUN questionnaire. */
const BILAN_QUESTIONS = [
  { key: "humeur", label: "Humeur", text: "Cette semaine, dans l'ensemble, tu te sentais comment?", choices: ["Bien", "Plutôt bien", "Moyen", "Plutôt bas"] },
  { key: "energie", label: "Énergie", text: "Ton niveau d'énergie?", choices: ["En forme", "Correct", "En baisse", "À plat"] },
  { key: "sommeil", label: "Sommeil", text: "Et ton sommeil, cette semaine?", choices: ["Réparateur", "Correct", "Agité", "Mauvais"] },
  { key: "stress", label: "Stress", text: "Le stress, de ton côté?", choices: ["Léger", "Présent", "Fort", "Écrasant"] },
  { key: "entourage", label: "Entourage", text: "Côté proches, tu t'es senti…", choices: ["Bien entouré", "Normal", "Un peu seul", "Isolé"] },
  { key: "japonais", label: "Japonais", text: "Et le japonais, cette semaine, l'envie était là?", choices: ["À fond", "Plutôt oui", "En dents de scie", "Pas du tout"] }
];
const BILAN_QUEST_INTRO = "Avant qu'on te laisse tranquille… j'ai six petites questions pour garder le fil de tes semaines. Ça prend moins d'une minute — tu réponds juste en touchant, tranquille.";
let bilanQuest = null;        // { id, step (-1 = introduction), answers: {} } | null
let pendingBilanQuestId = null; // bilan dont le questionnaire démarre à la fin du onEnd du lecteur
/* Marquage « bilan vu » partagé (fin de lecture sans questionnaire,
   fin de questionnaire, skip, fermeture en cours de questionnaire) :
   watched sur l'entrée + souvenir Archives { bilan: true } +
   sauvegarde + toast du Carnet de santé. Idempotent. */
function markBilanWatched(entry) {
  if (!entry || entry.watched) return;
  entry.watched = true;
  if (!P.watched.some(w => w.scriptId === entry.id)) {
    P.watched.push({ scriptId: entry.id, title: entry.title || (entry.script && entry.script.title) || "Bilan de la semaine", date: new Date().toISOString(), bilan: true });
  }
  save(); renderHome(); // le stand de l'Institut disparaît de la place
  toast("📋 Bilan ajouté à ton Carnet de santé.");
}
function startBilanQuest(id) {
  const entry = (P.readyBilans || []).find(b => b && b.id === id);
  if (!entry || entry.watched) return; // garde : jamais de questionnaire sur un bilan déjà vu
  bilanQuest = { id, step: -1, answers: {} };
  currentPlay = { kind: "bilan", id, firstView: true, quest: true };
  // Le lecteur vient de se fermer (fin du script) : on le rouvre
  // pour la phase questionnaire, panneaux de scène refermés.
  const chartEl = document.getElementById("ap-chart"); if (chartEl) chartEl.classList.add("hidden");
  const dataEl = document.getElementById("ap-data"); if (dataEl) dataEl.classList.add("hidden");
  const photoEl = document.getElementById("ap-photo"); if (photoEl) photoEl.classList.add("hidden");
  document.getElementById("aparte-overlay").classList.remove("hidden");
  renderBilanQuest();
}
function renderBilanQuest() {
  if (!bilanQuest) return;
  const box = document.getElementById("ap-box");
  const wrap = document.getElementById("ap-quest");
  const choicesEl = document.getElementById("ap-quest-choices");
  const progressEl = document.getElementById("ap-quest-progress");
  if (!box || !wrap || !choicesEl) return;
  box.classList.add("quest-mode");
  wrap.classList.remove("hidden");
  // Romain présente et pose les questions : son sprite, sa plaque.
  const artR = document.getElementById("ap-art-right"), artL = document.getElementById("ap-art-left");
  if (artL) artL.classList.add("hidden");
  if (artR) {
    const src = bilanArt("romain", { expr: bilanQuest.step === -1 ? "sourire" : "neutre" });
    if (artR.getAttribute("src") !== src) artR.src = src;
    artR.classList.remove("hidden"); artR.classList.remove("dim");
  }
  document.getElementById("ap-name").textContent = "Romain";
  const textEl = document.getElementById("ap-text");
  choicesEl.innerHTML = "";
  if (bilanQuest.step === -1) {
    textEl.textContent = BILAN_QUEST_INTRO;
    if (progressEl) progressEl.textContent = "";
    const b = document.createElement("button");
    b.type = "button"; b.className = "bilan-quest-choice bilan-quest-go"; b.textContent = "D'accord";
    b.addEventListener("click", e => { e.stopPropagation(); if (bilanQuest && bilanQuest.step === -1) { bilanQuest.step = 0; renderBilanQuest(); } });
    choicesEl.appendChild(b);
    return;
  }
  const q = BILAN_QUESTIONS[bilanQuest.step];
  if (!q) { finishBilanQuest("answers"); return; }
  textEl.textContent = q.text;
  if (progressEl) progressEl.textContent = "Question " + (bilanQuest.step + 1) + " sur " + BILAN_QUESTIONS.length;
  for (const label of q.choices) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "bilan-quest-choice"; b.textContent = label;
    b.dataset.questChoice = label;
    b.addEventListener("click", e => { e.stopPropagation(); answerBilanQuest(label); });
    choicesEl.appendChild(b);
  }
}
function answerBilanQuest(label) {
  if (!bilanQuest || bilanQuest.step < 0) return;
  const q = BILAN_QUESTIONS[bilanQuest.step];
  if (!q || !q.choices.includes(label)) return;
  bilanQuest.answers[q.key] = label;
  bilanQuest.step++;
  if (bilanQuest.step >= BILAN_QUESTIONS.length) finishBilanQuest("answers");
  else renderBilanQuest();
}
/* Clôture du questionnaire — mode "answers" (6 réponses),
   "skip" (bouton Passer) ou "close" (fermeture du lecteur en
   cours de questionnaire : answers reste null, voir l'en-tête).
   Dans les trois cas : bilan marqué watched via markBilanWatched
   (qui sauvegarde — answers part donc par le chemin habituel),
   lecteur fermé proprement, aucun état incohérent. */
function finishBilanQuest(mode) {
  const quest = bilanQuest;
  if (!quest) return;
  bilanQuest = null;
  const entry = (P.readyBilans || []).find(b => b && b.id === quest.id);
  if (entry) {
    if (mode === "answers") entry.answers = { humeur: quest.answers.humeur, energie: quest.answers.energie, sommeil: quest.answers.sommeil, stress: quest.answers.stress, entourage: quest.answers.entourage, japonais: quest.answers.japonais };
    else if (mode === "skip") entry.answers = "skip";
    // mode "close" : answers laissé à null volontairement (voir en-tête).
  }
  const wrap = document.getElementById("ap-quest"); if (wrap) wrap.classList.add("hidden");
  const box = document.getElementById("ap-box"); if (box) box.classList.remove("quest-mode");
  document.getElementById("aparte-overlay").classList.add("hidden");
  setAparteEventMode(false);
  currentPlay = null; sceneChart = null; sceneGuestArt = null; sceneGuestSprites = null;
  const apBg = document.getElementById("ap-bg"); if (apBg) apBg.classList.add("hidden"); // fond Institut refermé avec le plateau
  if (entry) markBilanWatched(entry);
  setTimeout(() => checkEventScenes(), 60); // une scène différée par ce lecteur peut partir
}
/* Affichage des réponses au Carnet de santé (Archives) : si
   answers est un OBJET, une ligne par question (libellé court +
   réponse choisie) ; si answers vaut "skip" ou null, RIEN de
   spécial — aucune mention, jamais moralisatrice. */
function bilanAnswersHTML(entry) {
  if (!entry || !entry.answers || typeof entry.answers !== "object") return "";
  const rows = BILAN_QUESTIONS.filter(q => entry.answers[q.key])
    .map(q => `<p class="bilan-answer-row"><span class="bilan-answer-q">${q.label}</span> : ${entry.answers[q.key]}</p>`).join("");
  return rows ? `<div class="bilan-answers">${rows}</div>` : "";
}

/* ── BOÎTE AUX LETTRES (2026-12-03) ─────────────────────────────
   Les partis écrivent au village : le guetteur dépose leurs
   lettres dans P.mailboxLetters (3 par départ, numérotées).
   Carte « 📬 Boîte aux lettres » sur l'accueil, EN DESSOUS des
   deux bannières fixes, avec badge du nombre de non-lues ; clic →
   écran liste (expéditeur, n°, date, lu/non-lu) → lecture dans un
   lecteur LETTRE simple (panneau texte, pas le lecteur VN) ;
   marquage lu persistant (save() — canaux habituels ; filet
   d'adoption : read local prioritaire, voir syncPlayerFromMJ). */
function mailboxUnread() {
  return (P.mailboxLetters || []).filter(l => l && !l.read).length;
}
function ensureMailboxContainer() {
  let el = $("#home-mailbox-card");
  if (el) return el;
  el = document.createElement("button");
  el.id = "home-mailbox-card";
  el.className = "home-aparte-card home-mailbox-card hidden";
  el.setAttribute("aria-label", "Boîte aux lettres");
  const anchor = $("#home-reserve-card") || $("#home-event-banner");
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(el, anchor.nextSibling);
  else { const home = $("#screen-home"); if (home) home.appendChild(el); }
  return el;
}
function renderMailboxCard() {
  if (!P) return;
  const card = ensureMailboxContainer();
  const letters = (P.mailboxLetters || []).filter(l => l && l.id);
  if (!letters.length) { card.classList.add("hidden"); card.innerHTML = ""; return; }
  const unread = mailboxUnread();
  card.innerHTML = `
    <span class="aa-emoji">📬</span>
    <span class="aa-text"><strong>📬 Boîte aux lettres${unread ? ` <span class="mailbox-badge">${unread}</span>` : ""}</strong><small>${unread ? `${unread} lettre${unread > 1 ? "s" : ""} non lue${unread > 1 ? "s" : ""} — les partis écrivent au village.` : "Les lettres des partis, à relire quand tu veux."}</small></span>
    <span class="action-btn aa-btn">Ouvrir</span>`;
  card.classList.remove("hidden");
  card.onclick = () => showScreen("mailbox");
}
function renderMailbox() {
  const body = $("#mailbox-body");
  if (!body || !P) return;
  const letters = [...(P.mailboxLetters || [])].filter(l => l && l.id)
    .sort((a, b) => String(b.deliveredAt || "").localeCompare(String(a.deliveredAt || "")));
  if (!letters.length) { body.innerHTML = `<p class="empty-note">Aucune lettre pour le moment. Quand un habitant quittera le village, ses lettres arriveront ici.</p>`; return; }
  body.innerHTML = letters.map(l => `
    <button class="letter-row${l.read ? "" : " unread"}" data-letter-open="${l.id}">
      <span class="letter-row-main"><strong>${l.fromName || "Un ancien habitant"}</strong> — lettre n°${l.numero || 1}${l.title ? ` · « ${l.title} »` : ""}</span>
      <span class="letter-row-meta">${l.deliveredAt ? new Date(l.deliveredAt).toLocaleDateString("fr-FR", { timeZone: "Asia/Tokyo" }) : ""} · ${l.read ? "Lue" : "Non lue"}</span>
    </button>`).join("");
  body.querySelectorAll("[data-letter-open]").forEach(b => b.addEventListener("click", () => openLetter(b.dataset.letterOpen)));
}
function openLetter(id) {
  const l = (P.mailboxLetters || []).find(x => x && x.id === id);
  if (!l) return;
  $("#letter-title").textContent = l.title ? `« ${l.title} »` : `Lettre de ${l.fromName || "un ancien habitant"}`;
  $("#letter-meta").textContent = `De ${l.fromName || "un ancien habitant"} · lettre n°${l.numero || 1}${l.deliveredAt ? ` · reçue le ${new Date(l.deliveredAt).toLocaleDateString("fr-FR", { timeZone: "Asia/Tokyo" })}` : ""}`;
  $("#letter-text").textContent = l.text || "";
  $("#letter-overlay").classList.remove("hidden");
  if (!l.read) { l.read = true; save(); renderMailbox(); renderMailboxCard(); }
}
function closeLetter() { $("#letter-overlay").classList.add("hidden"); }

/* ═══════════════ GALERIE DES MISSIONS (colis photo, demande du joueur, 2026-12-01) ═══════════════
   Les photos sont générées par le MJ pendant les missions (input
   colis_envoye) et déposées dans P.gallery ; l'appli les affiche :
   grille (vignette, titre, équipe, date) et plein écran au toucher,
   avec légende. LOT GALERIE (2026-12-02) : en-tête compteur
   « X photos », alerte douce à 100 photos (aucune limite dure) et
   SUPPRESSION UNITAIRE par le joueur (bouton par photo + modale de
   confirmation + tombstones galleryDeleted anti-résurrection). */
/* Photos AFFICHABLES de la Galerie : ni tombstonées (supprimées
   par le joueur — lot Galerie), ni masquées (photo d'une finale
   d'événement pas encore révélée, hiddenEventPhotoIds). */
function visibleGalleryPhotos() {
  if (!P || !Array.isArray(P.gallery)) return [];
  const hiddenPhotos = hiddenEventPhotoIds();
  const del = galleryDeletedSet();
  /* TRI D'AFFICHAGE (demande du joueur, 2026-12-04) : les photos les
     plus RÉCENTES d'abord — en descendant, on remonte le temps. Tri
     de RENDU seulement : le tableau stocké P.gallery garde son ordre
     d'ajout (le MJ y ajoute des entrées et s'appuie sur les ids, pas
     sur l'ordre). Date décroissante (champ `date`, repli
     `createdAt`) ; à date égale, l'entrée ajoutée le plus récemment
     (fin de tableau) passe d'abord ; sans date lisible, la photo est
     traitée comme la plus ancienne. */
  return P.gallery
    .map((ph, i) => ({ ph, i }))
    .filter(({ ph }) => ph && !hiddenPhotos.has(ph.id) && !del.has(ph.id))
    .sort((a, b) => {
      const ta = Date.parse(a.ph.date || a.ph.createdAt || "") || 0;
      const tb = Date.parse(b.ph.date || b.ph.createdAt || "") || 0;
      return (tb - ta) || (b.i - a.i);
    })
    .map(({ ph }) => ph);
}
function renderGalerie() {
  const box = $("#galerie-body");
  if (!box || !P) return;
  /* Les photos de résolution d'événement (référencées par
     P.eventFinale) restent MASQUÉES tant que l'événement est actif
     ou que sa finale n'a pas été lue (hiddenEventPhotoIds) : la
     Galerie ne révèle rien de la fin d'un événement en avance. */
  const photos = visibleGalleryPhotos();
  /* En-tête : compteur « X photos » + alerte DOUCE à partir de 100
     photos (décision du joueur : PAS de limite dure, jamais de
     suppression automatique — un simple mot, et le tri se fait à
     la main, photo par photo). */
  let html = `<div class="card galerie-head"><span class="galerie-count">📸 ${photos.length} photo${photos.length > 1 ? "s" : ""}</span></div>`;
  if (photos.length >= 100) {
    html += `<div class="galerie-alert">Ta galerie commence à être bien remplie — tu peux supprimer les photos une par une si tu veux faire du tri.</div>`;
  }
  if (!photos.length) {
    html += `<div class="card"><p class="empty-note">Aucune photo pour l'instant — envoie un appareil photo jetable à une équipe !</p></div>`;
  } else {
    html += `<div class="galerie-grid">${photos.map(ph => `
    <div class="galerie-card">
      <button class="galerie-open" data-gallery="${ph.id}">
        <img src="${ph.img}" alt="${ph.title || "Photo de mission"}" loading="lazy">
        <span class="galerie-title">${ph.title || "Mission"}</span>
        <span class="galerie-meta">${(ph.team || []).join(", ")}${ph.date ? ` · ${new Date(ph.date).toLocaleDateString("fr-FR", { timeZone: "Asia/Tokyo" })}` : ""}</span>
      </button>
      <button class="galerie-del" data-gallery-del="${ph.id}">Supprimer</button>
    </div>`).join("")}</div>`;
  }
  box.innerHTML = html;
  box.querySelectorAll("[data-gallery]").forEach(b => b.addEventListener("click", () => openGalleryPhoto(b.dataset.gallery)));
  box.querySelectorAll("[data-gallery-del]").forEach(b => b.addEventListener("click", () => askDeleteGalleryPhoto(b.dataset.galleryDel)));
}
/* ═══════════════ SWIPE HORIZONTAL PARTAGÉ (chantier « Swipe dans
   la Galerie », 2026-12-05) ═══════════════════════════════════════
   Détection de geste STRICTEMENT alignée sur le swipe entre lieux
   (écouteurs de #screen-lieu, voir lieuSwipeGo) : décision
   d'intention à 12 px (|dx| > 1,4 × |dy|), déclenchement à
   |dx| ≥ 60 px et |dx| > |dy|, preventDefault seulement une fois
   l'intention horizontale établie (le défilement vertical n'est
   JAMAIS gêné, et un geste qui devient vertical abandonne le
   suivi), jamais de swipe depuis un champ input/textarea/select.
   `canStart` (optionnel) peut opposer un veto dès le touchstart.
   onSwipe reçoit "next" (glissement vers la gauche) ou "prev"
   (glissement vers la droite). */
function attachHorizontalSwipe(el, onSwipe, canStart) {
  if (!el) return;
  let sx = 0, sy = 0, track = false, horiz = false;
  el.addEventListener("touchstart", e => {
    track = false; horiz = false;
    if (e.touches.length !== 1) return;
    const t = e.target;
    if (t && t.closest && t.closest("input, textarea, select")) return; // un champ : jamais de swipe
    if (canStart && !canStart()) return;
    const p = e.touches[0]; sx = p.clientX; sy = p.clientY; track = true;
  }, { passive: true });
  el.addEventListener("touchmove", e => {
    if (!track) return;
    const p = e.touches[0];
    const dx = p.clientX - sx, dy = p.clientY - sy;
    if (!horiz) {
      if (Math.abs(dx) >= 12 && Math.abs(dx) > Math.abs(dy) * 1.4) horiz = true;
      else if (Math.abs(dy) >= 12) { track = false; return; } // geste vertical : suivi abandonné, le scroll reste libre
    }
    if (horiz) e.preventDefault(); // intention horizontale établie : on fige le scroll le temps du geste
  }, { passive: false });
  el.addEventListener("touchend", e => {
    if (!track) return;
    track = false;
    const p = e.changedTouches[0];
    const dx = p.clientX - sx, dy = p.clientY - sy;
    if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy)) onSwipe(dx < 0 ? "next" : "prev");
  });
  el.addEventListener("touchcancel", () => { track = false; horiz = false; });
}
/* ═══════════════ VISIONNEUSE DE LA GALERIE + SWIPE (2026-12-05) ═══
   La visionneuse plein écran navigue dans la série des photos
   AFFICHABLES, dans le MÊME ordre que la grille (visibleGalleryPhotos :
   récent → ancien). Moyens de navigation : swipe horizontal (gauche =
   suivante, droite = précédente), flèches latérales ‹ › et points de
   progression sous la légende (compteur « i / n » au-delà de 12
   photos). PAS de boucle : aux extrémités le swipe ne navigue pas et
   déclenche un léger rebond visuel. Fermeture inchangée (✕, toucher
   hors de la boîte). La suppression reste dans la grille ; si la
   photo affichée disparaît de la série (suppression confirmée —
   confirmDeleteGalleryPhoto ferme déjà la visionneuse — ou adoption
   d'état), renderGalleryViewer referme proprement la visionneuse. */
let galleryViewId = null; // id de la photo affichée dans la visionneuse
function galleryCaptionHTML(ph) {
  return `<strong>${ph.title || "Mission"}</strong>${ph.lieu ? ` — ${ph.lieu}` : ""}<br>${(ph.team || []).join(", ")}${ph.date ? ` · ${new Date(ph.date).toLocaleDateString("fr-FR", { timeZone: "Asia/Tokyo" })}` : ""}`;
}
function renderGalleryViewer() {
  const photos = visibleGalleryPhotos();
  const i = photos.findIndex(ph => ph.id === galleryViewId);
  if (i < 0) { closeGallery(); return; } // photo disparue de la série : fermeture saine
  const ph = photos[i];
  const n = photos.length;
  let nav = "";
  if (n > 1) {
    const mid = n <= 12
      ? `<span class="gallery-dots" aria-hidden="true">${photos.map((_, k) => `<span class="gallery-dot${k === i ? " current" : ""}"></span>`).join("")}</span>`
      : `<span class="gallery-pos">${i + 1} / ${n}</span>`;
    nav = `<div class="gallery-nav">
      <button type="button" class="gallery-arrow" data-gal-nav="prev" aria-label="Photo précédente"${i === 0 ? " disabled" : ""}>‹</button>
      ${mid}
      <button type="button" class="gallery-arrow" data-gal-nav="next" aria-label="Photo suivante"${i === n - 1 ? " disabled" : ""}>›</button>
    </div>`;
  }
  $("#gallery-content").innerHTML = `
    <img class="gallery-full" src="${ph.img}" alt="${ph.title || "Photo de mission"}">
    <p class="gallery-caption">${galleryCaptionHTML(ph)}</p>${nav}`;
  $("#gallery-content").querySelectorAll("[data-gal-nav]").forEach(b =>
    b.addEventListener("click", () => galleryNavGo(b.dataset.galNav)));
}
function openGalleryPhoto(id) {
  if (!visibleGalleryPhotos().some(ph => ph.id === id)) return;
  galleryViewId = id;
  renderGalleryViewer();
  $("#gallery-overlay").classList.remove("hidden");
}
/* Navigation dans la visionneuse : renvoie false aux extrémités
   (pas de boucle) pour laisser le geste déclencher le rebond. */
function galleryNavGo(dir) {
  const photos = visibleGalleryPhotos();
  const i = photos.findIndex(ph => ph.id === galleryViewId);
  if (i < 0) return false;
  const j = dir === "next" ? i + 1 : i - 1;
  if (j < 0 || j >= photos.length) return false;
  galleryViewId = photos[j].id;
  renderGalleryViewer();
  return true;
}
/* Léger rebond visuel quand un swipe bute sur une extrémité. */
function galleryBump(dir) {
  const c = $("#gallery-content"); if (!c) return;
  c.classList.remove("gallery-bump-next", "gallery-bump-prev");
  void c.offsetWidth; // relance l'animation si la classe était déjà posée
  c.classList.add(dir === "next" ? "gallery-bump-next" : "gallery-bump-prev");
  setTimeout(() => c.classList.remove("gallery-bump-next", "gallery-bump-prev"), 260);
}
function closeGallery() { galleryViewId = null; $("#gallery-overlay").classList.add("hidden"); }
attachHorizontalSwipe($("#gallery-overlay"), dir => { if (!galleryNavGo(dir)) galleryBump(dir); });
$("#btn-close-gallery").addEventListener("click", closeGallery);
$("#gallery-overlay").addEventListener("click", e => { if (e.target.id === "gallery-overlay") closeGallery(); });

/* ═══════════════ SUPPRESSION UNITAIRE D'UNE PHOTO (lot Galerie,
   2026-12-02) ═══════════════════════════════════════════════════
   Chaque photo a son bouton « Supprimer » ; la confirmation retire
   l'entrée de P.gallery ET pose son id dans P.galleryDeleted
   (tombstones) DANS LA MÊME ÉCRITURE : le filet d'adoption de
   syncPlayerFromMJ fusionne les tombstones par union et retire
   les photos tombstonées de tout état adopté — la suppression
   survit donc aux adoptions basées sur des instantanés antérieurs.
   Suppression journalisée (input photo_supprimee) pour la
   traçabilité MJ. Aucune suppression automatique n'existe. */
let galleryDelTarget = null;
function askDeleteGalleryPhoto(id) {
  const ph = (P.gallery || []).find(x => x.id === id);
  if (!ph) return;
  galleryDelTarget = id;
  $("#gallery-del-text").textContent = `« ${ph.title || "Photo"} » — elle disparaîtra définitivement de ta galerie.`;
  $("#gallery-del-overlay").classList.remove("hidden");
}
function cancelDeleteGalleryPhoto() {
  galleryDelTarget = null;
  $("#gallery-del-overlay").classList.add("hidden");
}
function confirmDeleteGalleryPhoto() {
  const id = galleryDelTarget;
  cancelDeleteGalleryPhoto();
  if (!id || !P) return;
  P.gallery = (Array.isArray(P.gallery) ? P.gallery : []).filter(ph => !ph || ph.id !== id);
  if (!Array.isArray(P.galleryDeleted)) P.galleryDeleted = [];
  if (!P.galleryDeleted.includes(id)) P.galleryDeleted.push(id);
  logInput("photo_supprimee", { galleryId: id });
  save(); // pousse l'état (galerie réduite + tombstone) par le canal normal
  closeGallery();
  renderGalerie();
  toast("🗑 Photo supprimée de ta galerie.");
}
$("#btn-gallery-del-confirm").addEventListener("click", confirmDeleteGalleryPhoto);
$("#btn-gallery-del-cancel").addEventListener("click", cancelDeleteGalleryPhoto);
$("#btn-close-gallery-del").addEventListener("click", cancelDeleteGalleryPhoto);
$("#gallery-del-overlay").addEventListener("click", e => { if (e.target.id === "gallery-del-overlay") cancelDeleteGalleryPhoto(); });

/* ═══════════════ CARACTÈRE RÉVÉLÉ AU REGISTRE (amendement du joueur, 2026-12-01) ═══════════════
   Le caractère d'un résident (champ MJ `caracterePublic` de sa fiche)
   se révèle sur sa fiche Registre une fois qu'il a figuré dans au
   moins 4 apartés REGARDÉS par le joueur ; avant, la ligne affiche
   « Inconnu ». Le compteur se calcule depuis l'ALBUM du joueur :
   entrées P.watched résolues en duo par souvenirDuo (scripts de
   stock comme apartés livrés) + readyApartes marqués watched,
   dédupliqués par scène. (Ne pas se fier à parcours.apartes des
   fiches, pas tenu à jour.) Aucun compteur n'est affiché.
   COMBO du joueur (2026-12-01 au soir) : un aparté regardé dont le
   palier est ≥ 35 compte DOUBLE (poids 2 au lieu de 1) — c'est le
   bonus des paliers chers, avec la photo en Galerie au palier 45
   (générée par le MJ à la livraison). Le palier se lit sur l'entrée
   readyApartes de la scène (les entrées d'album n'en portent pas). */
function apartesVusPar(residentId) {
  const seen = new Set();
  let n = 0;
  const poids = (tier) => (tier >= 35 ? 2 : 1);
  for (const w of (P.watched || [])) {
    const duo = souvenirDuo(w);
    if (duo && duo.includes(residentId) && !seen.has(w.scriptId)) {
      seen.add(w.scriptId);
      const r = (P.readyApartes || []).find(x => x.id === w.scriptId);
      n += r ? poids(r.tier) : 1;
    }
  }
  for (const r of (P.readyApartes || [])) {
    if (r.watched && (r.firstId === residentId || r.secondId === residentId) && !seen.has(r.id)) { seen.add(r.id); n += poids(r.tier); }
  }
  return n;
}
function caractereRevele(r) {
  if (!(r && r.caracterePublic)) return false;
  /* Évolution = nouvelle personnalité (règle MJ) : le champ
     evoApartesBase (nombre d'apartés pondérés déjà vécus au moment
     de l'évolution) est retranché du compteur — après une
     évolution, le nouveau caractère reste « Inconnu » jusqu'à 4
     NOUVEAUX apartés vécus. Champ absent ou invalide → base 0,
     comportement historique inchangé. */
  const base = (typeof r.evoApartesBase === "number" && Number.isFinite(r.evoApartesBase) && r.evoApartesBase > 0) ? r.evoApartesBase : 0;
  return (apartesVusPar(r.id) - base) >= 4;
}

/* ═══════════════ POKÉDEX DU VILLAGE — PAR AXES DU JEU (demande du joueur, 2026-12-01 ; amendement n°5) ═══════════════
   PAS un Pokédex global ni par les 18 types officiels : un Pokédex
   par AXE DU JEU (les 9 axes de Bourg Pointage). Une espèce
   appartient au Pokédex d'un axe si le TYPE de l'axe fait partie de
   ses types officiels (1 ou 2) — une espèce à deux types d'axe
   (Lotad Eau/Plante) figure dans les DEUX Pokédex ; les espèces sans
   aucun type d'axe (Dragon pur, Glace pure…) n'apparaissent nulle
   part : assumé, elles ne sont pas collectionnables dans ce jeu.
   « Rencontré » est GLOBAL à l'espèce : union des dex du catalogue
   (tout statut : resident + partis) et du champ MJ
   optionnel P.pokedexSeen (visiteurs d'événements). Pastille verte
   ✓ = l'espèce VIT ACTUELLEMENT au village (statut « resident »).
   Le sélecteur liste les 9 axes (libellé d'axe, type, couleur du
   type, compteur propre) ; les axes pas encore débloqués portent
   une mention discrète « à débloquer » (axisUnlocked) mais leurs
   grilles restent CONSULTABLES. Compteur global : espèces UNIQUES
   rencontrées parmi celles présentes dans au moins un Pokédex
   d'axe (N calculé depuis les données, pas 493). Données : fichier
   statique assets/pokedex-data.js (nom FR + types par espèce,
   générés depuis PokeAPI à la construction — aucun appel réseau).
   Grilles construites une fois par signature d'état ; sprites en
   chargement paresseux ; aucune action au toucher sur les cartes. */
const POKEDEX_DATA = (typeof window !== "undefined" && Array.isArray(window.POKEDEX_DATA)) ? window.POKEDEX_DATA : [];
const POKEDEX_AXES = [
  { id: "combat", label: "Sport", typeLabel: "Combat", color: "#DD3A5F" },
  { id: "plante", label: "Alimentation", typeLabel: "Plante", color: "#4CAE50" },
  { id: "eau", label: "Eau", typeLabel: "Eau", color: "#3585E0" },
  { id: "psy", label: "Japonais", typeLabel: "Psy", color: "#F0567A" },
  { id: "normal", label: "Normal", typeLabel: "Normal", color: "#919AA2" },
  { id: "electrik", label: "Électrik", typeLabel: "Électrik", color: "#F2C230" },
  { id: "spectre", label: "Spectre", typeLabel: "Spectre", color: "#3F51A0" },
  { id: "sol", label: "Sol", typeLabel: "Sol", color: "#DC7F36" },
  { id: "feu", label: "Feu", typeLabel: "Feu", color: "#F6871F" }
];
const POKEDEX_AXIS_IDS = POKEDEX_AXES.map(a => a.id);
function pokedexSpeciesOfAxis(axisId) {
  const out = [];
  POKEDEX_DATA.forEach((e, i) => { if (e && Array.isArray(e.t) && e.t.includes(axisId)) out.push(i + 1); });
  return out;
}
const POKEDEX_TOTAL_UNIQUE = new Set(POKEDEX_AXES.flatMap(a => pokedexSpeciesOfAxis(a.id))).size;
function pokedexSets() {
  const seen = new Set(), living = new Set();
  for (const r of (MJ.residents || [])) {
    if (r && r.dex) { seen.add(r.dex); if (r.status === "resident") living.add(r.dex); }
  }
  for (const d of (P && Array.isArray(P.pokedexSeen) ? P.pokedexSeen : [])) {
    const n = +d;
    if (n >= 1 && n <= 493) seen.add(n);
  }
  return { seen, living };
}
let pokedexGridSig = null;
/* Écran Pokédex : le SÉLECTEUR des 9 axes (chaque ouverture d'écran
   y revient). Compteurs recalculés à chaque rendu. */
function renderPokedex() {
  const sel = $("#pokedex-selector");
  if (!sel || !P || !MJ) return;
  const { seen } = pokedexSets();
  const seenInDex = [...seen].filter(d => { const e = POKEDEX_DATA[d - 1]; return e && e.t.some(t => POKEDEX_AXIS_IDS.includes(t)); }).length;
  $("#pokedex-count").textContent = `${seenInDex} / ${POKEDEX_TOTAL_UNIQUE} espèces rencontrées`;
  sel.innerHTML = POKEDEX_AXES.map(a => {
    const list = pokedexSpeciesOfAxis(a.id);
    const x = list.filter(d => seen.has(d)).length;
    const locked = !axisUnlocked(a.id);
    return `<button class="dex-axis-btn" data-pokedex-axis="${a.id}" style="--axis-color:${a.color}">
      <span class="dex-axis-icon">${axisIcon(a.id)}</span>
      <span class="dex-axis-text"><strong>${a.label}</strong><small>type ${a.typeLabel}${locked ? ` · <em class="dex-locked">à débloquer</em>` : ""}</small></span>
      <span class="dex-axis-count">${x} / ${list.length} rencontrés</span>
    </button>`;
  }).join("");
  sel.querySelectorAll("[data-pokedex-axis]").forEach(b => b.addEventListener("click", () => openPokedexAxis(b.dataset.pokedexAxis)));
  $("#pokedex-gridwrap").classList.add("hidden");
  sel.classList.remove("hidden");
}
/* Grille d'UN axe : mêmes cartes que partout (silhouette + « ??? »,
   couleur + nom FR, pastille ✓ si l'espèce vit au village). */
function openPokedexAxis(axisId) {
  const a = POKEDEX_AXES.find(x => x.id === axisId);
  const grid = $("#pokedex-grid");
  if (!a || !grid || !P || !MJ) return;
  const { seen, living } = pokedexSets();
  const list = pokedexSpeciesOfAxis(axisId);
  const x = list.filter(d => seen.has(d)).length;
  $("#pokedex-grid-title").textContent = `Pokédex ${a.label} — type ${a.typeLabel}`;
  $("#pokedex-grid-count").textContent = `${x} / ${list.length} rencontrés`;
  const sig = axisId + "|" + [...seen].sort((p, q) => p - q).join(",") + "|" + [...living].sort((p, q) => p - q).join(",");
  if (pokedexGridSig !== sig) {
    pokedexGridSig = sig;
    grid.innerHTML = list.map(dex => {
      const vu = seen.has(dex);
      const nom = vu ? ((POKEDEX_DATA[dex - 1] || {}).n || "???") : "???";
      return `<div class="dex-card${vu ? " seen" : ""}">
      <span class="dex-num">N°${dex}</span>
      ${living.has(dex) ? `<span class="dex-dot" title="Vit actuellement au village">✓</span>` : ""}
      <img class="dex-sprite${vu ? "" : " silhouette"}" src="${villageSprite(dex)}" alt="${nom}" loading="lazy" onerror="this.onerror=null;this.src='${SPR}/${dex}.png'">
      <span class="dex-name">${nom}</span>
    </div>`;
    }).join("");
  }
  $("#pokedex-selector").classList.add("hidden");
  $("#pokedex-gridwrap").classList.remove("hidden");
  window.scrollTo({ top: 0 });
}
$("#btn-pokedex-back").addEventListener("click", () => {
  $("#pokedex-gridwrap").classList.add("hidden");
  $("#pokedex-selector").classList.remove("hidden");
  window.scrollTo({ top: 0 });
});

/* ═══════════════ BOUTIQUE À APARTÉS — MODE « DEMANDE » ═══════════════
   Décidé par le joueur le 2026-12-01 : le choix du second Pokémon doit
   être LIBRE. Le MJ propose le premier personnage (l'offre) ; le joueur
   choisit le second parmi TOUS les résidents et paie à la demande :
   - si une scène de ce duo est déjà écrite (stock : les scripts publiés
     par le MJ dans aparte_scripts), elle est livrée IMMÉDIATEMENT dans
     les « apartés prêts » — aucune demande n'est envoyée au MJ (seul
     l'achat est journalisé, comme avant, avec instant: true) ;
   - sinon, la demande part dans player_inputs (kind aparte_request) et
     reste affichée en « Demandes en cours » ; le MJ écrit la scène de
     son côté et la dépose dans player_state (readyApartes, mjRevision
     incrémenté) — l'appli l'affiche à l'ouverture suivante et le MJ
     prévient le joueur dans le fil.
   Une scène déjà dans l'album de souvenirs se relit gratuitement,
   comme avant. Les paliers restent 15/25/35/45 ; les prix payés
   suivent la grille du rééquilibrage 2026-12-03 (25/40/65/95),
   FIXES depuis la décision du joueur du même soir (la progressivité
   dans la journée a été abolie — voir aparteEffectivePrice). */
let shopSelection = {}; // offerId -> partnerId choisi
/* ═══════════════ BASSIN DE TITRES D'APARTÉS (2026-12-02) ═══════
   Validé par le joueur après le bug de la relance (des apartés
   déjà lus reproposés) : la boutique ne pioche plus dans un
   bassin fixe de 10 offres publiées, mais TIRE sa sélection dans
   le bassin de titres du MJ (game_state.data.aparteTitles, exposé
   en MJ.aparteTitles ; copie dans state.json pour le repli) :
     universal [123] — tous paliers ;
     t35 [33] — en plus, pour les offres à 35 Potins ;
     t45 [23] — en plus, pour les offres à 45 Potins ;
     ultra [7] — titres rarissimes : à chaque tirage d'une offre
     à 45, 5 % de chances de piocher dedans (offre ultra: true ;
     le guetteur reconnaîtra le titre et forcera l'apparition
     d'Okuba dans la scène).
   La sélection tirée (visibleCount offres) est persistée dans
   P.shopSelection (champ propre au joueur) ; la relance payante
   la REMPLACE par un nouveau tirage complet. REPLI : bassin
   absent ou vide → ancien comportement exact (MJ.shop.offers +
   rotation P.shopOffset de 2 en 2). */
function aparteTitlesPool() {
  const t = (typeof MJ !== "undefined" && MJ) ? MJ.aparteTitles : null;
  if (!t || typeof t !== "object" || Array.isArray(t)) return null;
  const universal = Array.isArray(t.universal) ? t.universal.filter(x => typeof x === "string" && x) : [];
  if (!universal.length) return null;
  const arr = k => Array.isArray(t[k]) ? t[k].filter(x => typeof x === "string" && x) : [];
  return { universal, t35: arr("t35"), t45: arr("t45"), ultra: arr("ultra") };
}
function shopPoolMode() { return !!aparteTitlesPool(); }
function shopAllTitles(pool) {
  return new Set([...pool.universal, ...pool.t35, ...pool.t45, ...pool.ultra]);
}
/* ═══ RÉÉQUILIBRAGE ÉCONOMIQUE DES APARTÉS (2026-12-03, décision
   du joueur : « trop riche d'un coup », les apartés chers étaient
   dévalués) :
   A. NOUVEAUX PRIX : les paliers 15/25/35/45 Potins deviennent
      25/40/65/95 Potins. Le PALIER reste l'identifiant (15/25/35/45)
      partout où la mécanique en dépend : pools de titres (t35/t45),
      combo « ≥ 35 compte double », photo au palier 45, crédit
      « aparté offert palier 25 » (freeAparte25). Seul le PRIX PAYÉ
      change, via APARTE_TIER_PRICES.
   B. PRIX FIXES (décision du joueur, 2026-12-03 au soir — elle
      ABOLIT la progressivité dans la journée appliquée le matin
      même : ×1,5 au 2e aparté du jour, ×2 ensuite) : le prix d'un
      palier est le MÊME à toute heure et quel que soit le nombre
      d'apartés déjà payés dans la journée — le prix affiché sur la
      carte est le prix débité, sans mention de majoration. Le
      compteur P.aparteDay devient DORMANT (ni lu ni écrit pour
      tarifer ; champ et filet d'adoption conservés pour les anciens
      états). La relance (reroll, 5 Potins) reste fixe elle aussi.
      L'absorption du surplus de Potins se fait désormais par la
      deuxième dépense : la FÊTE DU VILLAGE (50 Potins × résidents
      présents, voir plus bas, section « Fête du village »).
   C. SUPPRESSION DU PALIER 15 (décision du joueur, 2026-12-06) :
      le palier à 25 Potins disparaît PARTOUT — APARTE_TIERS ne
      contient plus que 25/35/45, la grille restante est 40/65/95
      Potins, le tirage de boutique ne produit plus le palier 15,
      une sélection persistée contenant une offre de palier 15 est
      invalidée (nouveau tirage), et le repli hors bassin filtre
      les offres héritées de palier 15. Le crédit « aparté offert
      palier 25 » (freeAparte25) n'est PAS concerné : il vise le
      palier 25, qui subsiste. */
const APARTE_TIERS = [25, 35, 45];
const APARTE_TIER_PRICES = { 25: 40, 35: 65, 45: 95 };
/* PRIX FINAL D'UN APARTÉ LIVRÉ (décision du joueur, 2026-12-03 —
   l'arbitrage ouvert depuis le 2026-12-01 est tranché) : LE PRIX
   SUIT LA SCÈNE LIVRÉE. Le prix d'un aparté est celui du palier de
   la scène réellement livrée (grille fixe ci-dessus), plus celui de
   la carte tirée en boutique : à la livraison, le MJ compare le prix
   payé (pricePaid, posé à l'achat) et le prix du palier de la scène
   (priceFinal) — payé plus cher → la différence est REMBOURSÉE en
   Potins au moment de la livraison ; scène d'un palier supérieur au
   prix payé → on ne réclame RIEN de plus (jamais de facturation
   après coup). L'appli n'affiche, après livraison, QUE le prix
   final : priceFinal posé par le MJ, à défaut le prix du palier de
   la scène (tier de l'entrée livrée), à défaut le prix payé. */
function aparteFinalPrice(r) {
  if (!r) return null;
  if (typeof r.priceFinal === "number") return r.priceFinal;
  if (r.tier && APARTE_TIER_PRICES[r.tier]) return APARTE_TIER_PRICES[r.tier];
  if (typeof r.pricePaid === "number") return r.pricePaid;
  return null;
}
/* Palier d'une offre : champ `tier` explicite (offres tirées
   depuis le 2026-12-03) ; à défaut, le `price` des offres
   héritées — offres publiées MJ.shop.offers et sélections
   persistées avant le rééquilibrage — VAUT palier (leur grille
   était 15/25/35/45, prix == palier). */
function offerTier(o) {
  if (!o) return null;
  if (APARTE_TIERS.includes(o.tier)) return o.tier;
  if (APARTE_TIERS.includes(o.price)) return o.price;
  return null;
}
function aparteBasePrice(o) {
  const t = offerTier(o);
  if (t) return APARTE_TIER_PRICES[t];
  return (o && typeof o.price === "number") ? o.price : 0;
}
/* Nombre d'apartés déjà PAYÉS dans la journée de jeu courante —
   CONSERVÉ pour compatibilité (anciens états, tests historiques) :
   depuis les PRIX FIXES (2026-12-03 au soir), plus rien ne s'en
   sert pour tarifer. */
function apartePaidTodayCount() {
  const d = normAparteDay(P && P.aparteDay);
  return d.date === todayStr() ? d.count : 0;
}
/* Prix qui SERA payé pour cette offre si la demande part
   maintenant : le prix FIXE du palier, à toute heure et quel que
   soit le nombre d'apartés déjà payés aujourd'hui. La forme de
   retour { base, mult, rank, price } est conservée (mult = 1,
   rank = 1) pour ne rien casser aux affichages existants. */
function aparteEffectivePrice(o) {
  const base = aparteBasePrice(o);
  return { base, mult: 1, rank: 1, price: base };
}
/* Ancien compteur de progressivité : devenu un NO-OP délibéré
   (décision « prix fixes ») — les appels existants sont conservés
   pour ne rien casser, mais le compteur P.aparteDay n'avance plus
   et ne sert plus à rien. */
function registerPaidAparte() { /* dormant : prix fixes, aucun compteur */ }
/* Palier d'une offre tirée : proportions héritées de l'ancien
   bassin fixe, palier 15 RETIRÉ (2026-12-06) en conservant les
   poids relatifs des trois autres (25 ≈ 3/7, 35 ≈ 2/7,
   45 ≈ 2/7 — seuils 0.43 / 0.71). */
function drawShopTier() {
  const r = Math.random();
  return r < 0.43 ? 25 : r < 0.71 ? 35 : 45;
}
function titlesForTier(pool, tier) {
  if (tier === 35) return [...pool.universal, ...pool.t35];
  if (tier === 45) return [...pool.universal, ...pool.t45];
  return pool.universal;
}
/* Filtre anti-déjà-vu du tirage : une offre (titre, imposé) est
   refusée si, pour TOUT partenaire possible, l'état de la carte
   (règle titre + duo de aparteStateFor) serait « vu » — chaque
   carte affichée doit proposer au moins un partenaire frais
   (demande / stock / pret / encours sont acceptés). */
function offerFullyVu(title, imposed) {
  const partners = (MJ.residents || []).filter(r => r.id !== imposed && r.status === "resident");
  if (!partners.length) return false;
  const probe = { id: "__probe__", title, imposed, tier: 25, price: 40 };
  return partners.every(p => aparteStateFor(probe, p.id).etat === "vu");
}
let shopDrawSeq = 0;
function drawOneOffer(pool, usedTitles, usedPairs, applyFilter) {
  const residents = (MJ.residents || []).filter(r => r.status === "resident"); // tirages d'apartés : résidents « resident » seulement
  if (!residents.length) return null;
  for (let attempt = 0; attempt < 40; attempt++) {
    const tier = drawShopTier();
    let title = null, ultra = false;
    if (tier === 45 && pool.ultra.length && Math.random() < 0.05) {
      title = pool.ultra[Math.floor(Math.random() * pool.ultra.length)];
      ultra = true;
    } else {
      const list = titlesForTier(pool, tier);
      title = list[Math.floor(Math.random() * list.length)];
    }
    if (!title || usedTitles.has(title)) continue;
    const imposed = residents[Math.floor(Math.random() * residents.length)].id;
    const key = title + "|" + imposed;
    if (usedPairs.has(key)) continue;
    if (applyFilter && offerFullyVu(title, imposed)) continue;
    return { id: "dyn-" + Date.now().toString(36) + "-" + (shopDrawSeq++), title, imposed, tier, price: APARTE_TIER_PRICES[tier], ultra };
  }
  return null;
}
/* Tire une sélection complète (visibleCount offres). Contraintes :
   titres uniques dans la sélection, pas de doublon (titre,
   imposé), filtre anti-déjà-vu — re-tirages bornés, puis repli
   gracieux sans le filtre si le village a déjà tout vu (la
   boutique ne doit jamais être vide). Renvoie null si le bassin
   est inexploitable. */
function drawShopSelection() {
  const pool = aparteTitlesPool();
  if (!pool) return null;
  const n = Math.max(1, (MJ.shop && MJ.shop.visibleCount) || 8);
  const out = [], usedTitles = new Set(), usedPairs = new Set();
  const take = applyFilter => {
    let guard = 0;
    while (out.length < n && guard++ < 400) {
      const o = drawOneOffer(pool, usedTitles, usedPairs, applyFilter);
      if (!o) break;
      out.push(o); usedTitles.add(o.title); usedPairs.add(o.title + "|" + o.imposed);
    }
  };
  take(true);
  if (out.length < n) take(false);
  return out.length ? out : null;
}
/* La sélection persistée fait foi tant qu'elle est valide : non
   vide, titres encore présents dans le bassin, personnages
   encore résidents. Sinon (premier affichage, bassin mis à jour,
   départ d'un résident), un nouveau tirage la remplace. */
function ensureShopSelection(force) {
  const pool = aparteTitlesPool();
  if (!pool) return;
  const all = shopAllTitles(pool);
  const cur = Array.isArray(P.shopSelection) ? P.shopSelection : null;
  const valid = !force && cur && cur.length > 0 && cur.every(o => o && all.has(o.title) && residentById(o.imposed) && APARTE_TIERS.includes(o.tier));
  if (valid) return;
  const drawn = drawShopSelection();
  if (drawn) { P.shopSelection = drawn; save(); }
}
function visibleOffers() {
  if (shopPoolMode()) {
    ensureShopSelection();
    if (Array.isArray(P.shopSelection) && P.shopSelection.length) {
      return P.shopSelection.slice(0, Math.max(1, (MJ.shop && MJ.shop.visibleCount) || P.shopSelection.length));
    }
    // Tirage impossible (aucun résident ?) : repli sur les offres publiées.
  }
  /* Repli hors bassin : les offres héritées de palier 15 (25 Potins,
     palier SUPPRIMÉ le 2026-12-06) sont filtrées — aucun aparté à
     25 Potins ne peut réapparaître par ce chemin. */
  const pool = (MJ.shop.offers || []).filter(o => o && o.tier !== 15 && o.price !== 15), n = MJ.shop.visibleCount, out = [];
  for (let i = 0; i < Math.min(n, pool.length); i++) out.push(pool[(P.shopOffset + i) % pool.length]);
  return out;
}
/* Stock immédiat : la scène d'une carte (offre + partenaire) se
   résout PAR IDENTITÉ DE SCÈNE, jamais par la seule paire
   (correction du joueur, 2026-12-01 : plusieurs scènes distinctes
   partagent le même duo — l'ancien système raisonnait par paire,
   et une carte finissait par « jouer » une autre scène déjà vue
   du même duo). Règles de résolution :
   (a) si le script lié à l'offre (offer.scriptId) existe et que sa
       paire == duo choisi, c'est LA scène de la carte ;
   (b) sinon, parmi les scripts dont la paire == duo, on préfère
       un NON regardé (ordre déterministe par id si plusieurs) ;
   (c) sinon (tous les scripts du duo sont regardés), aucun script
       ne se résout : la carte repart en demande fraîche.
   L'état « vu » ne vaut que pour LA scène résolue : preuves
   acceptées = « <scriptId> » ou « stock-<scriptId> » dans
   P.watched, ou l'entrée readyApartes « stock-<scriptId> » déjà
   regardée. Les entrées readyApartes « stock-… » ne matchent QUE
   leur propre script ; les scènes écrites par le MJ pour une
   demande précise (id sans préfixe « stock- ») continuent, elles,
   de matcher par paire. */
function scriptWatched(scriptId) {
  if (!scriptId) return false;
  if (P.watched.some(w => w.scriptId === scriptId || w.scriptId === "stock-" + scriptId)) return true;
  const r = (P.readyApartes || []).find(x => x.id === "stock-" + scriptId);
  return !!(r && r.watched);
}
function resolveStockScript(offer, partnerId) {
  const firstId = offer.imposed;
  const matches = Object.entries(MJ.scripts)
    .filter(([, sc]) => sc && Array.isArray(sc.pair) && samePair(sc.pair[0], sc.pair[1], firstId, partnerId))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)); // ordre déterministe par id
  if (!matches.length) return null;
  const own = matches.find(([id]) => id === offer.scriptId);
  if (own) return { scriptId: own[0], script: own[1] };
  const fresh = matches.find(([id]) => !scriptWatched(id));
  return fresh ? { scriptId: fresh[0], script: fresh[1] } : null;
}
/* État d'un duo (offre + partenaire choisi), du plus « disponible »
   au plus « à écrire » : pret (livré, non vu) > vu (souvenirs) >
   encours (demande déjà envoyée) > stock (scène écrite, livrable
   tout de suite) > demande (le MJ devra écrire la scène). */
function aparteStateFor(offer, partnerId) {
  const firstId = offer.imposed;
  // 1) Une scène écrite par le MJ pour une demande précise de CETTE
  //    carte (entrée non « stock- ») prime. CORRECTIF ANTI-DÉJÀ-VU
  //    (2026-12-02, bug joueur : la relance retombait sur des
  //    apartés déjà lus) : l'appariement des scènes MJ exige
  //    désormais le TITRE en plus de la paire — avant, n'importe
  //    quelle scène regardée du duo rendait TOUTE carte de ce duo
  //    « vu », quel que soit son titre. Désormais : même titre +
  //    même duo regardé → « vu » (règle 3) ; même duo mais titre
  //    différent → la carte repart en demande fraîche.
  const readyMJ = (P.readyApartes || []).find(r => r.firstId && r.secondId && !String(r.id).startsWith("stock-")
    && samePair(r.firstId, r.secondId, firstId, partnerId) && r.title === offer.title);
  if (readyMJ && !readyMJ.watched) return { etat: "pret", ready: readyMJ };
  // 2) La scène résolue par identité : déjà achetée et pas encore
  //    regardée → prête ; déjà regardée → souvenirs.
  const stock = resolveStockScript(offer, partnerId);
  if (stock) {
    const readyStock = (P.readyApartes || []).find(r => r.id === "stock-" + stock.scriptId);
    if (readyStock && !readyStock.watched) return { etat: "pret", ready: readyStock, stock };
    if (scriptWatched(stock.scriptId)) return { etat: "vu", stock };
  }
  // 3) La scène MJ de CETTE carte (même titre, même duo) déjà
  //    regardée → souvenirs.
  if (readyMJ && readyMJ.watched) return { etat: "vu", ready: readyMJ };
  // Anti-doublon par PAIRE (audit d'équilibrage, 2026-12-01) : une
  // demande en cours pour ce DUO bloque toute nouvelle demande du
  // même duo, quelle que soit l'offre utilisée — plusieurs offres
  // portent le même personnage imposé, l'ancien test par couple
  // (offre + partenaire) laissait passer un second débit et une
  // seconde demande pour le même duo via une autre offre.
  if ((P.pendingApartes || []).some(p => p.firstId && p.secondId && samePair(p.firstId, p.secondId, firstId, partnerId))) return { etat: "encours" };
  if (stock) return { etat: "stock", stock };
  return { etat: "demande" };
}
function duoNames(firstId, secondId) {
  return [residentById(firstId)?.name, residentById(secondId)?.name].filter(Boolean).join(" & ");
}
/* ═══════════════ BOOSTERS DE CARTES JAPONAISES (2026-12-02) ═══════
   Système validé par le joueur : 4 boosters (Vocabulaire, Kanji,
   Grammaire, Mixte) à 40 Potins, 5 cartes jamais en double, tirées
   dans les cartes NON possédées du set en cours ; le Mixte garantit
   au moins 1 carte de chaque catégorie. Ouverture façon Pocket :
   paquet à déchirer, cartes révélées une à une, la plus rare en
   dernier. Les cartes sont ajoutées à la collection (P.cards) DÈS le
   tirage : la cérémonie d'ouverture ne peut donc jamais perdre une
   carte payée, même fermée en cours de route.
   Données : le catalogue vit dans MJ.cardCatalogue (game_state.data.
   cardCatalogue, écrit par le MJ ; state.json en repli). Absent ou
   vide → la section s'affiche « bientôt », sans erreur. */
const BOOSTER_PRICE = 40;
const BOOSTER_SIZE = 5;
const BC_CATS = {
  vocabulaire: { label: "VOCABULAIRE", color: "#1faa1f", mid: "#2ecc2e", dark: "#0d6b0d", deep: "#084f08", win1: "#7ee86a", win2: "#c9ffb8" },
  kanji:       { label: "KANJI",       color: "#f04b17", mid: "#ff6a2a", dark: "#b02e05", deep: "#7e2003", win1: "#ffb03a", win2: "#ffd98a" },
  grammaire:   { label: "GRAMMAIRE",   color: "#1166ee", mid: "#2f8bff", dark: "#0a44a8", deep: "#062f75", win1: "#54b9ff", win2: "#bfe6ff" },
  mixte:       { label: "MIXTE",       color: "#e0a91c", mid: "#ffc93c", dark: "#9a6d00", deep: "#6e4d00", win1: "#ffd94d", win2: "#fff3b0" }
};
const BC_PACK_ORDER = ["vocabulaire", "kanji", "grammaire", "mixte"];
const BC_TIER_ORDER = { commun: 0, intermediaire: 1, rare: 2, legendaire: 3 };
const BC_TIER_BADGE = { commun: "COURANT · COMMUN", intermediaire: "INTERMÉDIAIRE", rare: "SPÉCIFIQUE · RARE", legendaire: "TRÈS DUR · LÉGENDAIRE" };
const BC_TIER_NOTE  = { commun: "courant · commun", intermediaire: "intermédiaire", rare: "spécifique · rare", legendaire: "très dur · légendaire" };
const BC_SET_NAMES  = { "1": "TRAIN DE VIE" };
const bcEsc = s => String(s ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
const cardCatalogue = () => (MJ && Array.isArray(MJ.cardCatalogue) && MJ.cardCatalogue.length) ? MJ.cardCatalogue : null;
const cardsOwnedSet = () => new Set((P.cards && P.cards.owned) || []);
const bcSetCards = set => (cardCatalogue() || []).filter(c => String(c.set) === String(set)).slice().sort((a, b) => (a.num || 0) - (b.num || 0));
function bcSetList() {
  const cat = cardCatalogue(); if (!cat) return [];
  const seen = new Map();
  for (const c of cat) if (!seen.has(String(c.set))) seen.set(String(c.set), c.set);
  return [...seen.values()].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
}
/* Set en cours : le POINTEUR player_state.data.currentSet (défaut 1),
   écrit par le MJ quand la mission d'ouverture du set suivant est
   récupérée (voir INFRA, « Passage de set »). L'appli ne l'avance
   JAMAIS toute seule : un set terminé reste le set en cours tant
   que le MJ n'a pas activé le suivant. Renvoie la valeur du set
   telle qu'elle figure au catalogue, ou null si le set pointé n'y
   figure pas (ou pas de catalogue). */
function bcCurrentSet() {
  const list = bcSetList();
  if (!list.length) return null;
  const ptr = (P && typeof P.currentSet === "number" && Number.isFinite(P.currentSet) && P.currentSet >= 1) ? P.currentSet : 1;
  const found = list.find(s => String(s) === String(ptr));
  return found !== undefined ? found : null;
}
/* Le set pointé est-il entièrement possédé ? (boutique « Set
   terminé » : la mission d'ouverture du set suivant fait le reste). */
function bcCurrentSetComplete() {
  const set = bcCurrentSet();
  if (set === null || set === undefined) return false;
  const owned = cardsOwnedSet();
  const cards = bcSetCards(set);
  return cards.length > 0 && cards.every(c => owned.has(c.id));
}
/* La mission d'ouverture du set SUIVANT est-elle déjà au tableau ?
   Le MJ ne la publie que lorsque le catalogue du set suivant est
   prêt en base : tant qu'elle n'existe pas, la boutique ne doit pas
   prétendre qu'elle attend le joueur à la Maison Commune (message
   honnête, chantier du 2026-12-13). */
function bcOpeningMissionReady() {
  const set = bcCurrentSet();
  if (set === null || set === undefined) return false;
  const next = Number(set) + 1;
  const nextId = `ouverture-set-${next}`;
  return (MJ && Array.isArray(MJ.missions) ? MJ.missions : []).some(m => missionIsOpening(m) && (String(m.id) === nextId || Number(m.nextSet) === next));
}
/* Set affiché au classeur : le set en cours, sinon le dernier set. */
function bcDisplaySet() {
  const cur = bcCurrentSet();
  if (cur !== null && cur !== undefined) return cur;
  const l = bcSetList();
  return l.length ? l[l.length - 1] : null;
}
/* Nom d'un set : le REGISTRE MJ (game_state.data.cardSets,
   [{ set, name, total }], lecture seule) prime ; repli sur le nom
   historique codé (Set 1), sinon "" (les affichages retombent alors
   sur « Set N »). */
function bcSetName(set) {
  const reg = (MJ && Array.isArray(MJ.cardSets)) ? MJ.cardSets.find(r => r && String(r.set) === String(set)) : null;
  if (reg && reg.name) return String(reg.name);
  return BC_SET_NAMES[String(set)] || "";
}
/* Libellé complet d'un set : « Set 2 « Plein Emploi » », ou « Set 2 »
   si le registre ne le nomme pas. */
const bcSetLabel = set => `Set ${set}${bcSetName(set) ? ` « ${bcSetName(set)} »` : ""}`;
const bcCardById = id => (cardCatalogue() || []).find(c => c.id === id) || null;

/* ── Tirage ───────────────────────────────────────────────────────
   Jamais de doublon : le vivier est limité aux cartes non possédées
   du set en cours. Booster de catégorie : cette catégorie d'abord,
   complétée par les autres catégories du set s'il en reste moins de
   5. Mixte : au moins 1 carte de chaque catégorie si disponible.
   Résultat trié par tier croissant — la plus rare se révèle en
   dernier pendant l'ouverture. */
function drawBoosterCards(catId) {
  const set = bcCurrentSet();
  if (set === null || set === undefined) return [];
  const owned = cardsOwnedSet();
  const pool = bcSetCards(set).filter(c => !owned.has(c.id));
  const pick = (arr, n) => {
    const a = arr.slice(), out = [];
    while (a.length && out.length < n) out.push(a.splice(Math.floor(Math.random() * a.length), 1)[0]);
    return out;
  };
  let drawn = [];
  if (catId === "mixte") {
    for (const cat of ["vocabulaire", "grammaire", "kanji"]) {
      const sub = pool.filter(c => c.cat === cat && !drawn.includes(c));
      if (sub.length) drawn.push(...pick(sub, 1));
    }
    drawn.push(...pick(pool.filter(c => !drawn.includes(c)), BOOSTER_SIZE - drawn.length));
  } else {
    drawn = pick(pool.filter(c => c.cat === catId), BOOSTER_SIZE);
    if (drawn.length < BOOSTER_SIZE) drawn.push(...pick(pool.filter(c => !drawn.includes(c)), BOOSTER_SIZE - drawn.length));
  }
  drawn = drawn.slice(0, BOOSTER_SIZE);
  drawn.sort((a, b) => (BC_TIER_ORDER[a.tier] ?? 0) - (BC_TIER_ORDER[b.tier] ?? 0));
  return drawn;
}

/* ── Visuel des paquets (gabarit des maquettes validées : logo
   stylisé « Train de Vie », vedette sans cadre sur son décor,
   soudures foil — tailles fluides en cqw, base 380 px) ─────────── */
function bcLogoSVG(uid) {
  return `<svg class="bpack-logo" viewBox="0 0 340 156" role="img" aria-label="Train de Vie">
    <defs>
      <linearGradient id="tdv-grad-${uid}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#fff7ae"/><stop offset=".38" stop-color="#ffd91f"/>
        <stop offset=".72" stop-color="#ffa200"/><stop offset="1" stop-color="#ff7a00"/>
      </linearGradient>
      <path id="tdv-arc1-${uid}" d="M 10 84 Q 170 60 330 84" fill="none"/>
      <path id="tdv-arc2-${uid}" d="M 24 146 Q 170 128 316 146" fill="none"/>
    </defs>
    <g transform="rotate(-2 170 78)">
      <text class="l1" fill="#0b1e4e" stroke="#0b1e4e" stroke-width="17" stroke-linejoin="round" paint-order="stroke"><textPath href="#tdv-arc1-${uid}" startOffset="50%">TRAIN</textPath></text>
      <text class="l1" fill="#4169d8" stroke="#4169d8" stroke-width="11" stroke-linejoin="round" paint-order="stroke"><textPath href="#tdv-arc1-${uid}" startOffset="50%">TRAIN</textPath></text>
      <text class="l1" fill="url(#tdv-grad-${uid})" stroke="#0b1e4e" stroke-width="4.5" stroke-linejoin="round" paint-order="stroke"><textPath href="#tdv-arc1-${uid}" startOffset="50%">TRAIN</textPath></text>
      <text class="l2" fill="#0b1e4e" stroke="#0b1e4e" stroke-width="15" stroke-linejoin="round" paint-order="stroke"><textPath href="#tdv-arc2-${uid}" startOffset="50%">DE VIE</textPath></text>
      <text class="l2" fill="#4169d8" stroke="#4169d8" stroke-width="10" stroke-linejoin="round" paint-order="stroke"><textPath href="#tdv-arc2-${uid}" startOffset="50%">DE VIE</textPath></text>
      <text class="l2" fill="url(#tdv-grad-${uid})" stroke="#0b1e4e" stroke-width="4" stroke-linejoin="round" paint-order="stroke"><textPath href="#tdv-arc2-${uid}" startOffset="50%">DE VIE</textPath></text>
    </g>
  </svg>`;
}
function bcDecorSVG(catId, uid) {
  const sky = `<defs><linearGradient id="sky-${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--win2)"/><stop offset="1" style="stop-color:var(--win1)"/></linearGradient></defs><rect width="380" height="272" fill="url(#sky-${uid})"/>`;
  if (catId === "vocabulaire") return `<svg class="bpack-decor" viewBox="0 0 380 272" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${sky}
    <circle cx="190" cy="126" r="88" fill="#ffffff" opacity=".45"/><circle cx="190" cy="126" r="60" fill="#ffffff" opacity=".5"/>
    <g stroke="var(--deep)" stroke-width="3" fill="none" opacity=".6"><path d="M0 24 Q 95 50 190 32 T 380 28"/><path d="M0 42 Q 95 66 190 50 T 380 46"/></g>
    <g fill="var(--deep)" opacity=".8"><rect x="30" y="16" width="7" height="182"/><rect x="14" y="32" width="39" height="6"/><rect x="340" y="10" width="7" height="188"/><rect x="324" y="26" width="39" height="6"/></g>
    <g opacity=".85"><rect x="196" y="150" width="178" height="44" rx="10" style="fill:var(--dark)"/><rect x="196" y="141" width="120" height="12" rx="6" style="fill:var(--dark)"/><g fill="#eafbe4"><rect x="208" y="160" width="20" height="14" rx="2"/><rect x="236" y="160" width="20" height="14" rx="2"/><rect x="264" y="160" width="20" height="14" rx="2"/><rect x="292" y="160" width="20" height="14" rx="2"/><rect x="320" y="160" width="20" height="14" rx="2"/></g><path d="M248 141 l14 -12 M262 129 l16 12" stroke="var(--deep)" stroke-width="3" fill="none"/></g>
    <g><rect x="52" y="56" width="46" height="30" rx="4" style="fill:var(--deep)"/><text x="75" y="79" font-size="19" fill="#ffffff" text-anchor="middle" font-weight="700">駅</text></g>
    <g opacity=".9"><rect x="316" y="156" width="30" height="40" rx="3" style="fill:var(--deep)"/><rect x="321" y="162" width="20" height="16" fill="#ffffff" opacity=".75"/><rect x="321" y="182" width="20" height="5" fill="#ffffff" opacity=".5"/></g>
    <rect y="196" width="380" height="76" style="fill:var(--dark)" opacity=".92"/><rect y="196" width="380" height="7" fill="#ffe066"/><rect y="216" width="380" height="4" fill="#ffffff" opacity=".35"/></svg>`;
  if (catId === "kanji") return `<svg class="bpack-decor" viewBox="0 0 380 272" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${sky}
    <circle cx="190" cy="128" r="90" fill="#ffffff" opacity=".4"/>
    <rect x="0" y="0" width="10" height="272" style="fill:var(--dark)" opacity=".5"/><rect x="370" y="0" width="10" height="272" style="fill:var(--dark)" opacity=".5"/>
    <rect y="28" width="380" height="4" style="fill:var(--dark)" opacity=".35"/>
    <g style="fill:var(--deep)" text-anchor="middle" font-weight="900"><text x="54" y="120" font-size="128" opacity=".20" transform="rotate(-6 54 120)">語</text><text x="328" y="98" font-size="104" opacity=".16" transform="rotate(5 328 98)">字</text><text x="316" y="240" font-size="120" opacity=".20" transform="rotate(-4 316 240)">文</text><text x="62" y="254" font-size="92" opacity=".15" transform="rotate(4 62 254)">読</text><text x="196" y="64" font-size="62" opacity=".12">書</text></g>
    <rect y="242" width="380" height="30" style="fill:var(--dark)" opacity=".55"/></svg>`;
  if (catId === "grammaire") return `<svg class="bpack-decor" viewBox="0 0 380 272" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${sky}
    <circle cx="190" cy="126" r="86" fill="#ffffff" opacity=".4"/>
    <path d="M146 240 L146 98 A44 44 0 0 1 234 98 L234 240 Z" fill="#eaf7ff" opacity=".85"/>
    <path d="M146 240 L146 98 A44 44 0 0 1 234 98 L234 240" fill="none" stroke="var(--deep)" stroke-width="6" opacity=".65"/>
    <line x1="190" y1="56" x2="190" y2="240" stroke="var(--deep)" stroke-width="5" opacity=".55"/><line x1="146" y1="152" x2="234" y2="152" stroke="var(--deep)" stroke-width="5" opacity=".55"/>
    <g opacity=".85"><rect x="8" y="76" width="9" height="32" fill="var(--dark)"/><rect x="19" y="65" width="10" height="43" fill="var(--c)"/><rect x="31" y="69" width="11" height="39" fill="#ffffff" opacity=".55"/><rect x="44" y="73" width="12" height="35" fill="var(--deep)"/><rect x="58" y="62" width="13" height="46" fill="var(--dark)"/><rect x="73" y="66" width="14" height="42" fill="var(--c)"/><rect x="89" y="70" width="9" height="38" fill="#ffffff" opacity=".55"/><rect x="100" y="74" width="10" height="34" fill="var(--deep)"/><rect x="112" y="63" width="11" height="45" fill="var(--dark)"/><rect x="4" y="108" width="126" height="7" style="fill:var(--deep)"/><rect x="254" y="76" width="9" height="32" fill="var(--dark)"/><rect x="265" y="65" width="10" height="43" fill="var(--c)"/><rect x="277" y="69" width="11" height="39" fill="#ffffff" opacity=".55"/><rect x="290" y="73" width="12" height="35" fill="var(--deep)"/><rect x="304" y="62" width="13" height="46" fill="var(--dark)"/><rect x="319" y="66" width="14" height="42" fill="var(--c)"/><rect x="335" y="70" width="9" height="38" fill="#ffffff" opacity=".55"/><rect x="346" y="74" width="10" height="34" fill="var(--deep)"/><rect x="358" y="63" width="11" height="45" fill="var(--dark)"/><rect x="250" y="108" width="126" height="7" style="fill:var(--deep)"/><rect x="8" y="134" width="9" height="32" fill="var(--dark)"/><rect x="19" y="123" width="10" height="43" fill="var(--c)"/><rect x="31" y="127" width="11" height="39" fill="#ffffff" opacity=".55"/><rect x="44" y="131" width="12" height="35" fill="var(--deep)"/><rect x="58" y="120" width="13" height="46" fill="var(--dark)"/><rect x="73" y="124" width="14" height="42" fill="var(--c)"/><rect x="89" y="128" width="9" height="38" fill="#ffffff" opacity=".55"/><rect x="100" y="132" width="10" height="34" fill="var(--deep)"/><rect x="112" y="121" width="11" height="45" fill="var(--dark)"/><rect x="4" y="166" width="126" height="7" style="fill:var(--deep)"/><rect x="254" y="134" width="9" height="32" fill="var(--dark)"/><rect x="265" y="123" width="10" height="43" fill="var(--c)"/><rect x="277" y="127" width="11" height="39" fill="#ffffff" opacity=".55"/><rect x="290" y="131" width="12" height="35" fill="var(--deep)"/><rect x="304" y="120" width="13" height="46" fill="var(--dark)"/><rect x="319" y="124" width="14" height="42" fill="var(--c)"/><rect x="335" y="128" width="9" height="38" fill="#ffffff" opacity=".55"/><rect x="346" y="132" width="10" height="34" fill="var(--deep)"/><rect x="358" y="121" width="11" height="45" fill="var(--dark)"/><rect x="250" y="166" width="126" height="7" style="fill:var(--deep)"/></g>
    <rect y="240" width="380" height="32" style="fill:var(--dark)" opacity=".88"/></svg>`;
  return `<svg class="bpack-decor" viewBox="0 0 380 272" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${sky}
    <circle cx="196" cy="118" r="72" fill="#ffffff" opacity=".45"/><circle cx="196" cy="118" r="48" fill="#fff8d0" opacity=".65"/>
    <g fill="var(--dark)" opacity=".55"><rect x="6" y="182" width="58" height="38"/><path d="M1 182 L35 166 L69 182 Z"/></g>
    <g fill="var(--dark)" opacity=".55"><rect x="238" y="176" width="66" height="44"/><path d="M233 176 L271 160 L309 176 Z"/></g>
    <g fill="var(--dark)" opacity=".55"><rect x="314" y="184" width="58" height="36"/><path d="M309 184 L343 168 L377 184 Z"/></g>
    <g fill="var(--dark)" opacity=".5"><rect x="150" y="192" width="42" height="28"/><path d="M145 192 L171 176 L197 192 Z"/></g>
    <g opacity=".88"><rect x="92" y="96" width="34" height="124" style="fill:var(--deep)"/><path d="M85 96 L109 64 L133 96 Z" style="fill:var(--deep)"/><circle cx="109" cy="122" r="13" fill="#fff3b0" stroke="var(--deep)" stroke-width="3"/><path d="M109 122 L109 112 M109 122 L116 127" stroke="var(--deep)" stroke-width="2.5" fill="none"/><rect x="103" y="176" width="12" height="20" fill="#fff3b0" opacity=".8"/></g>
    <rect y="218" width="380" height="54" style="fill:var(--deep)" opacity=".9"/>
    <g style="fill:var(--deep)" opacity=".95"><path d="M-10 272 L-10 224 L64 194 L118 224 L118 272 Z"/><path d="M390 272 L390 224 L316 194 L262 224 L262 272 Z"/></g></svg>`;
}
/* ── Vedettes des boosters PAR SET (décision n°93 du joueur,
   2026-12-07, trois versions) : chaque set a SES vedettes,
   lues dans les données — plus de constantes figées. Pour
   chaque catégorie, la vedette est, par ordre de priorité :
   (1) celle inscrite par le MJ dans le registre du set
   (game_state.data.cardSets, champ `vedettes` de l'entrée du
   set, posé à la préparation du set en même temps que le
   catalogue) ; (2) à défaut, le PREMIER Pokémon légendaire
   de la catégorie dans l'ordre du set (première carte de
   tier « legendaire » portant un Pokémon) ; (3) à défaut,
   null — bcHeroHTML retombe alors sur la mise en scène
   historique (Kibagon / Alakazam / trio Zarbi). Le paquet
   mixte réunit les trois vedettes du set. */
function bcSetVedettes(set) {
  const reg = (MJ && Array.isArray(MJ.cardSets)) ? MJ.cardSets.find(r => r && String(r.set) === String(set)) : null;
  const cards = bcSetCards(set);
  const out = {};
  for (const cat of ["vocabulaire", "grammaire", "kanji"]) {
    const v = reg && reg.vedettes && typeof reg.vedettes === "object" ? reg.vedettes[cat] : null;
    if (v && v.dex) { out[cat] = { dex: v.dex, name: v.name || "" }; continue; }
    const leg = cards.find(c => c.cat === cat && c.tier === "legendaire" && c.poke && c.poke.dex);
    out[cat] = leg ? { dex: leg.poke.dex, name: leg.poke.name || "" } : null;
  }
  return out;
}
function bcHeroHTML(catId) {
  const ved = bcSetVedettes(bcDisplaySet());
  const heroImg = cat => `<img class="bpack-hero" src="${SPR}/${ved[cat].dex}.png" alt="${bcEsc(ved[cat].name || "Pokémon légendaire")}">`;
  if (catId === "vocabulaire") return ved.vocabulaire ? heroImg("vocabulaire") : `<img class="bpack-hero-kib" src="assets/boosters/kibagon.png" alt="Kibagon">`;
  if (catId === "kanji") return ved.kanji ? heroImg("kanji") : `<div class="bpack-trio kanji-trio">
      <img class="z1" src="${SPR}/201-b.png" alt="Zarbi B"><img class="z2" src="${SPR}/201-f.png" alt="Zarbi F"><img class="z3" src="${SPR}/201-question.png" alt="Zarbi ?">
    </div>`;
  if (catId === "grammaire") return ved.grammaire ? heroImg("grammaire") : `<img class="bpack-hero" src="${SPR}/65.png" alt="Alakazam">`;
  const trioImg = (cat, cls, fallback) => ved[cat] ? `<img class="${cls}" src="${SPR}/${ved[cat].dex}.png" alt="${bcEsc(ved[cat].name || "Pokémon légendaire")}">` : fallback;
  return `<div class="bpack-trio mix-trio">
      ${trioImg("vocabulaire", "kib", `<img class="kib" src="assets/boosters/kibagon.png" alt="Kibagon">`)}${trioImg("kanji", "zarbi", `<img class="zarbi" src="${SPR}/201.png" alt="Zarbi">`)}${trioImg("grammaire", "ala", `<img class="ala" src="${SPR}/65.png" alt="Alakazam">`)}
    </div>`;
}
function boosterPackHTML(catId, uid) {
  const c = BC_CATS[catId];
  const set = bcDisplaySet();
  const total = set !== null && set !== undefined ? bcSetCards(set).length : 160;
  const vars = `--c:${c.color};--mid:${c.mid};--dark:${c.dark};--deep:${c.deep};--win1:${c.win1};--win2:${c.win2};`;
  return `<div class="bpack-slot"><div class="bpack" style="${vars}">
    <div class="bpack-crimp"></div><div class="bpack-perf"></div>
    <div class="bpack-inner">
      <div class="bpack-set-small">SET ${bcEsc(set ?? 1)} · BOURG POINTAGE</div>
      ${bcLogoSVG(uid)}
      <div class="bpack-set-sub">EXTENSION N°${bcEsc(set ?? 1)}</div>
      <div class="bpack-stage">${bcDecorSVG(catId, uid)}${bcHeroHTML(catId)}</div>
      <div class="bpack-cat">${c.label}</div>
      <div class="bpack-badges">
        <span class="bpack-badge gold">${BOOSTER_SIZE} CARTES</span>
        <span class="bpack-badge white">${catId === "mixte" ? "TOUTES CATÉGORIES" : "JAPONAIS N2"}</span>
      </div>
      <div class="bpack-fineprint">BOOSTER ${c.label}${catId === "mixte" ? " · JAPONAIS N2" : ""}<br>${total} CARTES À COLLECTIONNER</div>
    </div>
    <div class="bpack-perf b"></div><div class="bpack-crimp bottom"></div>
  </div></div>`;
}

/* ── Section boosters de la boutique ────────────────────────────── */
function bcRemainingIn(catId) {
  const set = bcCurrentSet();
  if (set === null || set === undefined) return 0;
  const owned = cardsOwnedSet();
  const cards = bcSetCards(set).filter(c => !owned.has(c.id));
  return catId === "mixte" ? cards.length : cards.filter(c => c.cat === catId).length;
}
function renderBoosters() {
  const box = $("#shop-boosters");
  if (!box) return;
  const catalogue = cardCatalogue();
  if (!catalogue) {
    box.innerHTML = `<div class="bst-head">
        <h4 class="shop-section-title">🃏 Boosters de cartes japonaises</h4>
        <p class="bst-intro">Des paquets de 5 cartes à collectionner — vocabulaire, kanji et grammaire du N2, chacune portée par un Pokémon (ou, pour le keigo, par un personnage célèbre). <strong>Bientôt :</strong> le MJ prépare le Set 1 « Train de Vie »…</p>
      </div>`;
    return;
  }
  const set = bcDisplaySet();
  const setCardsAll = bcSetCards(set);
  const owned = cardsOwnedSet();
  const ownedCount = setCardsAll.filter(c => owned.has(c.id)).length;
  // « Set terminé » = le set EN COURS (pointeur) est entièrement
  // possédé : la boutique attend alors la mission d'ouverture du
  // set suivant (le MJ l'active, l'appli n'avance jamais seule).
  const complete = setCardsAll.length > 0 && ownedCount >= setCardsAll.length;
  box.innerHTML = `
    <div class="bst-head">
      <h4 class="shop-section-title">🃏 Boosters de cartes japonaises — ${bcEsc(bcSetLabel(set))} (set en cours)</h4>
      <p class="bst-intro">Chaque paquet : <strong>${BOOSTER_SIZE} cartes nouvelles</strong> (jamais de doublon), ${BOOSTER_PRICE} Baies — la monnaie de l'étude, gagnée avec ton japonais et tes missions. La boutique ne vend que le <strong>set en cours</strong> ; l'examen de la Bibliothèque pioche dans <strong>toute ta collection</strong>, le quiz d'Okuba dans le <strong>set en cours</strong> seulement.</p>
      <div class="bst-head-row">
        <span class="bst-counter">Ta collection : <strong>${ownedCount} / ${setCardsAll.length}</strong> cartes</span>
        ${(P.freeBoosters || 0) > 0 ? `<span class="bst-counter trophy-credit">🎁 <strong>${P.freeBoosters} booster${P.freeBoosters > 1 ? "s" : ""} offert${P.freeBoosters > 1 ? "s" : ""}</strong> — le prochain achat coûte 0 Baie (booster offert, consommé en priorité)</span>` : ""}
        <button class="buy-btn" id="btn-open-classeur">${icon("book")} Ouvrir le classeur</button>
      </div>
    </div>
    <div class="bst-grid">
      ${BC_PACK_ORDER.map(catId => {
        const remain = bcRemainingIn(catId);
        let btn, note;
        if (complete) { btn = `<button class="buy-btn bst-buy" data-booster="${catId}" disabled>Collection complète ! 🎉</button>`; note = bcOpeningMissionReady() ? "Collection complète ! La mission d'ouverture du prochain set t'attend à la Maison Commune." : "Collection complète — bravo ! Le prochain set est en préparation : sa mission d'ouverture apparaîtra au tableau dès qu'il sera prêt."; }
        else if ((P.freeBoosters || 0) > 0) { btn = `<button class="buy-btn bst-buy" data-booster="${catId}">Ouvrir — 🎁 offert</button>`; note = catId === "mixte" ? "Au moins une carte de chaque catégorie." : `Plus que ${remain} carte(s) à découvrir dans cette catégorie.`; }
        else if ((P.baies || 0) < BOOSTER_PRICE) { btn = `<button class="buy-btn bst-buy" data-booster="${catId}" disabled>Il te manque ${BOOSTER_PRICE - (P.baies || 0)} Baies</button>`; note = catId === "mixte" ? "Au moins une carte de chaque catégorie." : `Plus que ${remain} carte(s) à découvrir dans cette catégorie.`; }
        else { btn = `<button class="buy-btn bst-buy" data-booster="${catId}">Ouvrir — ${BOOSTER_PRICE} Baies</button>`; note = catId === "mixte" ? "Au moins une carte de chaque catégorie." : (remain > 0 ? `Plus que ${remain} carte(s) à découvrir dans cette catégorie.` : "Catégorie complétée : ce paquet piochera dans les autres catégories du set."); }
        return `<div class="bst-pack">${boosterPackHTML(catId, "shop-" + catId)}<p class="bst-note">${note}</p>${btn}</div>`;
      }).join("")}
    </div>`;
  const oc = $("#btn-open-classeur");
  if (oc) oc.addEventListener("click", () => showScreen("collection"));
  box.querySelectorAll("[data-booster]").forEach(b => b.addEventListener("click", () => buyBooster(b.dataset.booster)));
}

/* ── Achat + tirage ─────────────────────────────────────────────── */
let boosterBusy = false;
let boosterLastBuyAt = 0;
function buyBooster(catId) {
  // Anti-double au clic : verrou synchrone + fenêtre de garde après
  // un achat (un double-tap ne débite jamais deux fois).
  if (boosterBusy || Date.now() - boosterLastBuyAt < 800) return;
  if (!cardCatalogue()) { toast("🃏 Les boosters arrivent bientôt — le MJ prépare le set."); return; }
  if (bcCurrentSet() === null || bcCurrentSetComplete()) { toast(bcOpeningMissionReady() ? "🎉 Set terminé ! Tu as toutes les cartes de ce set — le prochain set s'ouvrira par une grande mission à la Maison Commune." : "🎉 Set terminé ! Tu as toutes les cartes de ce set — le prochain set est en préparation : sa mission d'ouverture apparaîtra bientôt au tableau."); renderBoosters(); return; }
  // Crédit « booster offert » (trophée) : consommé EN PRIORITÉ — prix 0 Baie tant qu'il en reste.
  const useFreeBooster = (typeof P.freeBoosters === "number" ? P.freeBoosters : 0) > 0;
  if (!useFreeBooster && (P.baies || 0) < BOOSTER_PRICE) { toast(`🫐 Il te manque ${BOOSTER_PRICE - (P.baies || 0)} Baies pour ouvrir un booster — elles se gagnent avec ton japonais et tes missions.`); return; }
  const drawn = drawBoosterCards(catId);
  if (!drawn.length) { toast("🎉 Set terminé ! Tu as toutes les cartes de ce set."); renderBoosters(); return; }
  boosterBusy = true;
  boosterLastBuyAt = Date.now();
  try {
    if (useFreeBooster) P.freeBoosters -= 1; // crédit consommé : aucun débit de Baies
    else P.baies -= BOOSTER_PRICE; // débit immédiat sur les BAIES (deuxième ressource, 2026-12-02) — les Potins ne paient plus les boosters
    for (const c of drawn) if (!P.cards.owned.includes(c.id)) P.cards.owned.push(c.id);
    P.cards.totalDrawn += drawn.length;
    logInput("booster_achat", { cat: catId, set: drawn[0].set, cards: drawn.map(c => c.id), price: useFreeBooster ? 0 : BOOSTER_PRICE, currency: useFreeBooster ? "offert" : "baies", freeBooster: useFreeBooster });
    save(); renderBandeau(); renderBoosters();
    openBoosterCeremony(drawn, catId);
    checkTrophies(); // les cartes tirées peuvent débloquer des trophées de collection (célébrations différées par la cérémonie d'ouverture en cours, puis affichées à sa fermeture via le ticker)
  } finally { boosterBusy = false; }
}

/* ── Maîtrise par carte (système validé par le joueur, 2026-12-02) ──
   Chaque carte possédée porte des statistiques (P.cardStats, champ
   propre au joueur) alimentées EN DIRECT par les trois surfaces de
   test : révision libre (à chaque évaluation), examen (à chaque
   réponse, comptabilisé à la complétion) et quiz (à chaque réponse)
   — uniquement pour les questions au format carte (cardId présent) ;
   l'ancien format textuel ne comptabilise rien. Niveaux : Nouvelle
   (jamais vue) → En apprentissage (vue) → Solide (2 réussites
   d'affilée) → Maîtrisée (3 réussites d'affilée couvrant ≥ 2
   directions différentes ; en révision classique, la direction
   compte comme « sens »). Étoile fragilisée : 1er échec sur une
   carte maîtrisée → fragile (étoile creuse ☆) ; une réussite
   re-solidifie ; 2e échec avant re-solidification → maîtrise perdue
   (retour Solide) ; la regagner ne demande alors que 2 réussites
   d'affilée (everMastered). */
function cardStatsOf(cardId) {
  if (!P || !cardId || !P.cardStats || typeof P.cardStats !== "object") return null;
  const s = P.cardStats[cardId];
  return s && typeof s === "object" ? s : null;
}
const cardIsMastered = cardId => { const s = cardStatsOf(cardId); return !!(s && s.mastered); };
function cardMasteryLevel(cardId) {
  const s = cardStatsOf(cardId);
  if (!s || !s.seen) return "nouvelle";
  if (s.mastered) return "maitrisee";
  if ((s.streak || 0) >= 2 || s.everMastered) return "solide";
  return "apprentissage";
}
/* File des maîtrises FRAÎCHEMENT gagnées (animation étoile, demande
   du joueur, 2026-12-04) : recordCardResult y pousse chaque passage
   à « Maîtrisée » ; les surfaces (révision, quiz) la vident aussitôt
   pour jouer l'effet, l'examen la vide à la complétion pour son
   écran de résultat. */
let masteryFXQueue = [];
function drainMasteryFX() { const q = masteryFXQueue; masteryFXQueue = []; return q; }
function cardTitleOf(cardId) {
  const c = (MJ && Array.isArray(MJ.cardCatalogue)) ? MJ.cardCatalogue.find(x => x && x.id === cardId) : null;
  return c ? (c.title || "") : "";
}
/* L'effet lui-même : étoile dorée qui jaillit + 6 mini-étoiles +
   bandeau, 1 seconde au total, sans bloquer (pointer-events: none),
   retiré tout seul. `container` = l'overlay de la surface en cours. */
function showMasteryFX(container, notionTitle, regained) {
  if (!container) return;
  const fx = document.createElement("div");
  fx.className = "mastery-fx";
  const minis = Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI * 2 * i) / 6 + 0.4;
    const dx = Math.round(Math.cos(a) * 88), dy = Math.round(Math.sin(a) * 88);
    return `<span class="mastery-mini" style="--dx:${dx}px;--dy:${dy}px;animation-delay:${(i * 0.03).toFixed(2)}s">★</span>`;
  }).join("");
  fx.innerHTML = `<div class="mastery-star-wrap"><span class="mastery-star">★</span>${minis}</div>
    <div class="mastery-banner">⭐ ${regained ? "Maîtrise retrouvée !" : "Carte maîtrisée !"}${notionTitle ? `<span class="mastery-notion">${notionTitle}</span>` : ""}</div>`;
  container.appendChild(fx);
  setTimeout(() => fx.remove(), 1100);
}
function recordCardResult(cardId, ok, dir) {
  if (!P || !cardId) return;
  if (!P.cardStats || typeof P.cardStats !== "object" || Array.isArray(P.cardStats)) P.cardStats = {};
  let s = P.cardStats[cardId];
  if (!s || typeof s !== "object") s = P.cardStats[cardId] = { seen: 0, ok: 0, ko: 0, streak: 0, dirs: [], mastered: false, fragile: false, everMastered: false };
  if (!Array.isArray(s.dirs)) s.dirs = [];
  const wasMastered = !!s.mastered;
  let fxRegained = false;
  s.seen = (s.seen || 0) + 1;
  if (ok) {
    s.ok = (s.ok || 0) + 1;
    s.streak = (s.streak || 0) + 1;
    const d = dir || "sens";
    if (!s.dirs.includes(d)) s.dirs.push(d);
    if (s.mastered) s.fragile = false; // une réussite re-solidifie l'étoile
    else {
      const need = s.everMastered ? 2 : 3; // regagner la maîtrise : 2 réussites d'affilée suffisent
      if (s.streak >= need && (s.everMastered || s.dirs.length >= 2)) {
        s.mastered = true; s.everMastered = true; s.fragile = false;
        // RÉCUPÉRATION (trophées, 2026-12-02) : la carte avait PERDU
        // sa maîtrise (lostMastery posé à la démotion) et la regagne
        // → une récupération est comptée, une seule fois par cycle
        // perte → regain (le drapeau est consommé au regain).
        if (s.lostMastery) { s.lostMastery = false; fxRegained = true; P.trophyRecoveries = (typeof P.trophyRecoveries === "number" ? P.trophyRecoveries : 0) + 1; }
      }
    }
  } else {
    s.ko = (s.ko || 0) + 1;
    if (s.mastered) {
      if (s.fragile) { s.mastered = false; s.fragile = false; s.lostMastery = true; } // 2e échec avant re-solidification : maîtrise perdue, retour Solide — la perte est MÉMORISÉE pour la récupération future
      else s.fragile = true; // 1er échec : étoile fragilisée
    }
    s.streak = 0; s.dirs = [];
  }
  if (!wasMastered && s.mastered) masteryFXQueue.push({ cardId, regained: fxRegained }); // animation étoile : la surface consommera la file
  save();
  checkTrophies(); // un résultat peut débloquer un trophée de maîtrise / sans-faute / récupération
}

/* ═══════════════ TROPHÉES PAR SET (validés par le joueur, 2026-12-02) ═══════════════
   Mécanique ENTIÈREMENT côté appli : sources = P.cards.owned (la
   collection), P.cardStats (la maîtrise) et le catalogue
   (game_state.data.cardCatalogue : catégorie / tier / keigo de
   chaque carte). Grille du Set 1 « Train de Vie » (160 cartes :
   70 vocabulaire, 50 grammaire, 40 kanji, 13 légendaires,
   12 keigo) : 48 trophées — Collection (récompenses en Baies,
   paliers totaux et par catégorie, catégories complètes, set
   complet = 150 Potins + 80 Baies + 1 booster offert), Maîtrise
   (récompenses en Potins, paliers totaux et par catégorie,
   catégories entièrement maîtrisées, set complet = 300 Potins +
   1 aparté offert palier 25 + titre « Maître de <set> » affiché
   dans le Classeur), Spéciaux (légendaires et keigo, obtenus et
   maîtrisés ; « Sans faute » par catégorie = maîtriser une carte
   de la catégorie sans l'avoir JAMAIS ratée — cardStats.ko === 0 ;
   « Récupération » = cartes redevenues maîtrisées après une perte,
   comptées par P.trophyRecoveries via cardStats[].lostMastery).
   Les définitions sont GÉNÉRÉES depuis le catalogue du set
   (totaux de catégories, légendaires et keigo lus dans les
   données) : un set futur hérite de la même grille.
   Déblocage : checkTrophies() est appelé à chaque changement
   pertinent (recordCardResult, achat/ouverture de booster,
   démarrage, synchro, ouverture du Classeur) — tout trophée
   nouvellement atteint est daté dans P.trophies.sets[set].unlocked, sa
   récompense créditée UNE SEULE FOIS (le déblocage fait foi), et
   une célébration s'affiche (file : une à la fois, différée
   pendant les flux fragiles, retentée par le ticker).
   RÉTROACTIVITÉ : au premier passage, les trophées déjà atteints
   (collection des cartes actuelles, maîtrise prouvée par
   cardStats) se débloquent et créditent normalement. */
const TROPHY_CATS = ["vocabulaire", "grammaire", "kanji"];
const TROPHY_CAT_LABEL = { vocabulaire: "Vocabulaire", grammaire: "Grammaire", kanji: "Kanji" };
/* ── État des trophées PAR SET (passage de set, 2026-12-02) ──────
   Forme actuelle : P.trophies = { sets: { [set]: { unlocked:
   { [trophyId]: dateISO } } } }. L'ancien format plat
   { unlocked: {...} } contenait les trophées du SET 1 : il est
   MIGRÉ sous le set 1 (à l'identique, dates comprises) par
   normTrophies — appelée par loadPlayer et syncPlayerFromMJ, et
   paresseusement par trophyUnlockedFor. */
function normTrophies(t) {
  const out = { sets: {} };
  if (t && typeof t === "object" && !Array.isArray(t)) {
    if (t.sets && typeof t.sets === "object" && !Array.isArray(t.sets)) {
      for (const [k, v] of Object.entries(t.sets)) {
        out.sets[String(k)] = { unlocked: (v && typeof v.unlocked === "object" && !Array.isArray(v.unlocked)) ? { ...v.unlocked } : {} };
      }
    }
    if (t.unlocked && typeof t.unlocked === "object" && !Array.isArray(t.unlocked)) {
      const dst = out.sets["1"] || (out.sets["1"] = { unlocked: {} });
      for (const [tid, d] of Object.entries(t.unlocked)) if (!(tid in dst.unlocked)) dst.unlocked[tid] = d;
    }
  }
  return out;
}
/* Carte des déblocages d'UN set (créée au besoin, après migration
   paresseuse de l'ancien format). Les ids de trophées gardent leur
   préfixe « s<set>- » historique : les déblocages du Set 1 sont
   conservés à l'identique. */
function trophyUnlockedFor(set) {
  if (!P.trophies || typeof P.trophies !== "object" || Array.isArray(P.trophies) || !P.trophies.sets) P.trophies = normTrophies(P.trophies);
  const key = String(set);
  if (!P.trophies.sets[key] || typeof P.trophies.sets[key] !== "object" || Array.isArray(P.trophies.sets[key])) P.trophies.sets[key] = { unlocked: {} };
  if (!P.trophies.sets[key].unlocked || typeof P.trophies.sets[key].unlocked !== "object" || Array.isArray(P.trophies.sets[key].unlocked)) P.trophies.sets[key].unlocked = {};
  return P.trophies.sets[key].unlocked;
}
function trophySets() {
  const cat = cardCatalogue();
  if (!cat) return [];
  return [...new Set(cat.map(c => c.set))].sort((a, b) => a - b);
}
function trophyMetrics(set) {
  const cards = bcSetCards(set);
  const ownedSet = cardsOwnedSet();
  const oc = cards.filter(c => ownedSet.has(c.id));
  const mc = oc.filter(c => cardIsMastered(c.id));
  const byCat = cat => ({ all: cards.filter(c => c.cat === cat), owned: oc.filter(c => c.cat === cat), mastered: mc.filter(c => c.cat === cat) });
  const cats = {};
  for (const cat of TROPHY_CATS) cats[cat] = byCat(cat);
  return {
    total: cards.length, owned: oc.length, mastered: mc.length, cats,
    legTotal: cards.filter(c => c.tier === "legendaire").length,
    legOwned: oc.filter(c => c.tier === "legendaire").length,
    legMastered: mc.filter(c => c.tier === "legendaire").length,
    keigoTotal: cards.filter(c => !!c.keigo).length,
    keigoOwned: oc.filter(c => !!c.keigo).length,
    keigoMastered: mc.filter(c => !!c.keigo).length,
    sansFaute: cat => mc.filter(c => c.cat === cat && !((cardStatsOf(c.id) || {}).ko)).length,
    recup: (typeof P.trophyRecoveries === "number" ? P.trophyRecoveries : 0)
  };
}
/* Paliers PROPORTIONNELS (passage de set, 2026-12-02) : les seuils
   ne sont plus codés pour le Set 1 (160 cartes, 70/50/40) mais
   recalculés depuis la composition RÉELLE du set (totaux lus dans
   le catalogue) — fractions calées sur le Set 1, dont les seuils
   historiques sont reproduits À L'IDENTIQUE (les ids de trophées,
   qui portent le seuil, ne changent donc pas pour le Set 1 :
   col-total 10/25/50/80/120, col-catégories 15/35/55 · 10/25/40 ·
   10/20/30, légendaires 1/5/10/13 et 1/3/5/13, keigo 1/12 et
   1/5/12 — 48 trophées). Pour un set de 200 cartes, les paliers
   grandissent avec lui. paliers(total, fractions, rewards) :
   seuils = arrondi(fraction × total), bornés à [1, total],
   dédupliqués, dans l'ordre. */
function trophyPaliers(total, fractions, rewards) {
  const out = [];
  fractions.forEach((f, i) => {
    const s = Math.min(total, Math.max(1, Math.round(total * f)));
    if (s >= 1 && s <= total && !out.some(x => x[0] === s)) out.push([s, rewards[i]]);
  });
  return out;
}
function trophyDefs(set) {
  const M = trophyMetrics(set);
  const defs = [];
  const add = (id, fam, label, seuil, val, reward) => defs.push({ id: `s${set}-${id}`, set, fam, label, seuil, val, reward });
  // — Collection (Baies) — paliers totaux : fractions du Set 1 (10/25/50/80/120 sur 160)
  for (const [s, r] of trophyPaliers(M.total, [0.0625, 0.15625, 0.3125, 0.5, 0.75], [5, 7, 12, 17, 25])) add(`col-total-${s}`, "Collection", `${s} cartes dans ta collection`, s, M.owned, { baies: r });
  // Paliers par catégorie : fractions propres à chaque catégorie dans le Set 1 (vocabulaire /70, grammaire /50, kanji /40)
  const colCatFrac = { vocabulaire: [15 / 70, 35 / 70, 55 / 70], grammaire: [10 / 50, 25 / 50, 40 / 50], kanji: [10 / 40, 20 / 40, 30 / 40] };
  for (const cat of TROPHY_CATS) for (const [s, r] of trophyPaliers(M.cats[cat].all.length, colCatFrac[cat], [5, 10, 15])) add(`col-${cat}-${s}`, "Collection", `${s} cartes ${TROPHY_CAT_LABEL[cat]} en collection`, s, M.cats[cat].owned.length, { baies: r });
  for (const cat of TROPHY_CATS) { const tot = M.cats[cat].all.length; if (tot) add(`col-${cat}-complet`, "Collection", `Catégorie ${TROPHY_CAT_LABEL[cat]} complète (${tot} cartes)`, tot, M.cats[cat].owned.length, { potins: 37, baies: 20 }); }
  if (M.total) add("col-set-complet", "Collection", `Set complet — les ${M.total} cartes en collection`, M.total, M.owned, { potins: 75, baies: 40, freeBooster: 1 });
  // — Maîtrise (Potins) — paliers totaux : 1 fixe, puis fractions du Set 1 (5/15/40/80 sur 160)
  for (const [s, rw] of [[1, { potins: 5 }], ...trophyPaliers(M.total, [5 / 160, 15 / 160, 40 / 160, 80 / 160], [{ potins: 10 }, { potins: 17 }, { potins: 27, baies: 7 }, { potins: 40, baies: 12 }]).filter(([s]) => s > 1)]) add(`mas-total-${s}`, "Maîtrise", `${s} carte${s > 1 ? "s" : ""} maîtrisée${s > 1 ? "s" : ""}`, s, M.mastered, rw);
  for (const cat of TROPHY_CATS) {
    const tot = M.cats[cat].all.length;
    if (tot) add(`mas-${cat}-10`, "Maîtrise", `10 cartes ${TROPHY_CAT_LABEL[cat]} maîtrisées`, Math.min(10, tot), M.cats[cat].mastered.length, { potins: 15 });
    if (tot) add(`mas-${cat}-complet`, "Maîtrise", `Catégorie ${TROPHY_CAT_LABEL[cat]} entièrement maîtrisée (${tot} cartes)`, tot, M.cats[cat].mastered.length, { potins: 30, baies: 10 });
  }
  if (M.total) add("mas-set-complet", "Maîtrise", `Set complet — les ${M.total} cartes maîtrisées`, M.total, M.mastered, { potins: 150, freeAparte: 1, titre: true });
  // — Spéciaux — légendaires et keigo : paliers proportionnels aux totaux RÉELS du set (Set 1 : 13 légendaires, 12 keigo)
  for (const [s, rw] of trophyPaliers(M.legTotal, [1 / 13, 5 / 13, 10 / 13, 1], [{ baies: 5 }, { baies: 10 }, { baies: 17 }, { baies: 25, potins: 12 }])) add(`leg-obt-${s}`, "Spéciaux", `${s} carte${s > 1 ? "s" : ""} légendaire${s > 1 ? "s" : ""} obtenue${s > 1 ? "s" : ""}`, s, M.legOwned, rw);
  for (const [s, rw] of trophyPaliers(M.legTotal, [1 / 13, 3 / 13, 5 / 13, 1], [{ potins: 10 }, { potins: 17 }, { potins: 25 }, { potins: 50, baies: 20 }])) add(`leg-mas-${s}`, "Spéciaux", `${s} carte${s > 1 ? "s" : ""} légendaire${s > 1 ? "s" : ""} maîtrisée${s > 1 ? "s" : ""}`, s, M.legMastered, rw);
  for (const [s, rw] of trophyPaliers(M.keigoTotal, [1 / 12, 1], [{ baies: 5 }, { baies: 20, potins: 10 }])) add(`keigo-obt-${s}`, "Spéciaux", `${s} carte${s > 1 ? "s" : ""} keigo obtenue${s > 1 ? "s" : ""}`, s, M.keigoOwned, rw);
  for (const [s, rw] of trophyPaliers(M.keigoTotal, [1 / 12, 5 / 12, 1], [{ potins: 10 }, { potins: 20 }, { potins: 40, baies: 15 }])) add(`keigo-mas-${s}`, "Spéciaux", `${s} carte${s > 1 ? "s" : ""} keigo maîtrisée${s > 1 ? "s" : ""}`, s, M.keigoMastered, rw);
  for (const cat of TROPHY_CATS) add(`sansfaute-${cat}`, "Spéciaux", `Sans faute ${TROPHY_CAT_LABEL[cat]} — une carte maîtrisée sans l'avoir jamais ratée`, 1, M.sansFaute(cat), { potins: 12 });
  if (set === trophySets()[0]) {
    add("recup-1", "Spéciaux", "Récupération — une carte a regagné sa maîtrise perdue", 1, M.recup, { potins: 7 });
    add("recup-5", "Spéciaux", "Récupération ×5 — cinq cartes ont regagné leur maîtrise perdue", 5, M.recup, { potins: 20 });
  }
  return defs;
}
function trophyRewardLines(def) {
  const rw = (def && def.reward) || {};
  const lines = [];
  if (rw.potins) lines.push(`<strong>+${rw.potins} ${icon("potins")}</strong>`);
  if (rw.baies) lines.push(`<strong>+${rw.baies} ${baiesIconHTML()}</strong>`);
  if (rw.freeBooster) lines.push(`🎁 <strong>1 booster offert</strong> — il t'attend au Bazar (prix 0 à l'achat, consommé en priorité)`);
  if (rw.freeAparte) lines.push(`🎭 <strong>1 aparté offert (palier 25)</strong> — aucun Potin débité à la demande`);
  if (rw.titre) lines.push(`👑 <strong>Titre « Maître de ${bcEsc(bcSetName(def.set) || ("Set " + def.set))} »</strong> — affiché dans l'en-tête de ton Classeur`);
  return lines;
}
const trophyRewardText = def => {
  const rw = (def && def.reward) || {};
  const p = [];
  if (rw.potins) p.push(`+${rw.potins} Potins`);
  if (rw.baies) p.push(`+${rw.baies} Baies`);
  if (rw.freeBooster) p.push("1 booster offert");
  if (rw.freeAparte) p.push("1 aparté offert (palier 25)");
  if (rw.titre) p.push(`titre « Maître de ${bcSetName(def.set) || ("Set " + def.set)} »`);
  return p.join(" · ");
};
let trophyQueue = [];       // définitions en attente de célébration (file, une à la fois)
let trophyShowing = false;  // une célébration est à l'écran
function checkTrophies() {
  if (!P || !cardCatalogue()) return [];
  if (!P.trophies || typeof P.trophies !== "object" || Array.isArray(P.trophies) || !P.trophies.sets) P.trophies = normTrophies(P.trophies);
  const newly = [];
  for (const set of trophySets()) {
    const unlocked = trophyUnlockedFor(set);
    for (const def of trophyDefs(set)) {
      if (unlocked[def.id]) continue;
      if (def.val >= def.seuil) {
        unlocked[def.id] = new Date().toISOString();
        const rw = def.reward || {};
        if (rw.potins) P.potins += rw.potins;
        if (rw.baies) P.baies = (typeof P.baies === "number" ? P.baies : 0) + rw.baies;
        if (rw.freeBooster) P.freeBoosters = Math.min(1, (typeof P.freeBoosters === "number" ? P.freeBoosters : 0) + rw.freeBooster); // plafond global 1 — boosters offerts NON CUMULABLES (règle du joueur, 2026-12-29) : un crédit accordé alors qu'un est déjà détenu n'est pas ajouté
        if (rw.freeAparte) P.freeAparte25 = (typeof P.freeAparte25 === "number" ? P.freeAparte25 : 0) + rw.freeAparte;
        newly.push(def);
      }
    }
  }
  if (newly.length) {
    save(); renderBandeau();
    for (const d of newly) if (!trophyQueue.some(q => q.id === d.id)) trophyQueue.push(d);
    showNextTrophyCeleb();
  }
  return newly;
}
function trophyCelebBlocked() {
  if (missionStoryBlockedByOverlay()) return true; // VN / quiz / booster / aparté en cours
  const ms = $("#mission-story-overlay");
  if (ms && !ms.classList.contains("hidden")) return true; // pop-up d'histoire : elle passe d'abord
  if (examRun && !examRun.done) return true; // examen en cours : la célébration attend la fin de la session
  if (revisionRun && !revisionRun.over) return true; // révision libre en cours : idem
  return false;
}
function showNextTrophyCeleb() {
  if (trophyShowing) return;
  const def = trophyQueue[0];
  if (!def) return;
  if (trophyCelebBlocked()) return; // différée : le ticker (2 s) retentera
  trophyQueue.shift();
  trophyShowing = true;
  const box = $("#trophy-content");
  if (!box) { trophyShowing = false; return; }
  box.innerHTML = `
    <p class="ms-kicker">🏆 Trophée débloqué !</p>
    <h4 class="ms-title">${bcEsc(def.label)}</h4>
    <p class="trophy-fam-line">${def.fam} — Set ${def.set}${bcSetName(def.set) ? ` « ${bcEsc(bcSetName(def.set))} »` : ""}</p>
    <div class="ms-gains"><h4>🎁 Récompense</h4>${trophyRewardLines(def).map(l => `<p class="ms-gain-line">${l}</p>`).join("")}</div>
    <div class="ms-actions"><button class="action-btn" id="btn-trophy-ok">Super !</button></div>`;
  $("#trophy-overlay").classList.remove("hidden");
  $("#btn-trophy-ok").addEventListener("click", closeTrophyCeleb);
}
function closeTrophyCeleb() {
  $("#trophy-overlay").classList.add("hidden");
  trophyShowing = false;
  setTimeout(showNextTrophyCeleb, 150); // célébrations en file : la suivante aussitôt
}
/* Étoile de maîtrise, affichée dans un coin de la carte (album,
   révision, examen, quiz) : ★ pleine si maîtrisée, ☆ creuse si
   fragilisée, rien sinon. */
function bcStarHTML(card) {
  if (!card || !card.id) return "";
  const s = cardStatsOf(card.id);
  if (!s || !s.mastered) return "";
  return s.fragile
    ? `<span class="bc-star fragile" title="Maîtrise fragilisée — une réussite la re-solidifie, un nouvel échec la fait perdre">☆</span>`
    : `<span class="bc-star" title="Carte maîtrisée">★</span>`;
}

/* ── Gabarit de carte (V4 validé, tailles fluides en cqw) ───────── */
function bcNotionSize(title) {
  const n = [...String(title || "")].length;
  if (n <= 1) return 26; if (n === 2) return 20; if (n === 3) return 17.4;
  if (n === 4) return 15; if (n === 5) return 13; if (n === 6) return 11.5;
  if (n === 7) return 10; return Math.max(7.5, 72 / n);
}
function bcCardName(card) { return card.npc ? (card.npc.name || "") : (card.poke ? (card.poke.name || "") : ""); }
function bcBadgeText(card) {
  if (card.keigo) return "KEIGO · " + (typeof card.keigo === "string" && card.keigo.trim() ? card.keigo.trim().toUpperCase() : "HONORIFIQUE");
  return BC_TIER_BADGE[card.tier] || "COMMUN";
}
function bcArtHTML(card, mini) {
  // Entête : artwork officiel du PNJ pour les cartes keigo (repli
  // élégant = initiale dorée si l'image n'est pas sourcée), sinon le
  // sprite officiel PokeAPI du Pokémon.
  if (card.npc && card.npc.img) {
    const initial = bcEsc((card.npc.name || "?").trim().charAt(0) || "?");
    return `<span class="bc-npcwrap"><span class="bc-npcinitial">${initial}</span><img class="bc-npcimg" src="assets/${bcEsc(card.npc.img)}" alt="${bcEsc(card.npc.name || "")}" onload="if(this.previousElementSibling)this.previousElementSibling.style.visibility='hidden'" onerror="this.remove()"></span>`;
  }
  if (card.poke && card.poke.dex) return `<img class="bc-sprite" src="${SPR}/${card.poke.dex}.png" alt="${bcEsc(card.poke.name || "")}">`;
  return `<span class="bc-npcinitial solo">?</span>`;
}
function bcCardVars(card) {
  const c = BC_CATS[card.cat] || BC_CATS.vocabulaire;
  return `--c:${c.color};--mid:${c.mid};--dark:${c.dark};--deep:${c.deep};--win1:${c.win1};--win2:${c.win2};`;
}
/* Gabarits de carte paramétrables (2026-12-02) : `opts` sert les
   modes de test à masquage — hide* retire le champ du DOM (révision
   libre : la partie cachée n'existe pas avant révélation) et blur*
   le floute en CSS (examen/quiz : la question EST la carte, la
   partie testée y est floutée). Sans opts, le rendu est l'historique
   exact, plus l'étoile de maîtrise quand la carte est maîtrisée. */
function cardRectoHTML(card, opts) {
  opts = opts || {};
  const c = BC_CATS[card.cat] || BC_CATS.vocabulaire;
  const total = bcSetCards(card.set).length || 160;
  const notionHTML = opts.hideNotion
    ? `<div class="bc-notion bc-masked-zone" style="font-size:${bcNotionSize(card.title)}cqw">？？？</div>`
    : `<div class="bc-notion${opts.blurNotion ? " bc-blur" : ""}" style="font-size:${bcNotionSize(card.title)}cqw">${bcEsc(card.title)}</div>`;
  const readingHTML = opts.hideReading
    ? `<div class="bc-reading bc-masked-zone">？？？</div>`
    : `<div class="bc-reading${opts.blurReading ? " bc-blur" : ""}">${bcEsc(card.reading)}</div>`;
  return `<div class="bc-card" style="${bcCardVars(card)}">${bcStarHTML(card)}<div class="bc-panel">
    <div class="bc-topband"><div class="bc-cat-name">${c.label}</div><div class="bc-diff-badge">${bcEsc(bcBadgeText(card))}</div></div>
    <div class="bc-window">${bcArtHTML(card)}</div>
    <div class="bc-name-band">${bcEsc(bcCardName(card).toUpperCase())}</div>
    <div class="bc-notion-zone">
      ${notionHTML}
      ${readingHTML}
    </div>
    <div class="bc-bottom-strip">
      <span class="bc-set"><span class="l1">BOURG POINTAGE · N2</span><span class="l2">SET ${bcEsc(card.set)}${bcSetName(card.set) ? " — " + bcSetName(card.set) : ""}</span></span>
      <span class="bc-num">${String(card.num || 0).padStart(3, "0")}/${total}</span>
    </div>
  </div></div>`;
}
function cardVersoHTML(card, opts) {
  opts = opts || {};
  /* ANTI-FUITE SENS/COMPOSÉS (2026-12-03, signalement du joueur) :
     le catalogue sépare désormais `sens` (français propre) et
     `composes` (les composés japonais formés avec le kanji — donnée
     d'ÉTUDE). En consultation libre (aucun masquage), le verso
     affiche sens + composés comme avant la scission. Dès que le
     verso sert de face QUESTION (masquage hide ou blur : examen,
     quiz, révision libre en mode masqué), seuls le sens propre
     s'affiche — les composés écriraient la réponse dans l'énoncé
     pour les cartes kanji (dir « mot » / « kanji »). */
  const maskedCtx = !!(opts.hideNotion || opts.hideReading || opts.hideExemple || opts.hideSens ||
    opts.blurNotion || opts.blurReading || opts.blurExemple || opts.blurSens || opts.testMode);
  const sensHTML = (!maskedCtx && card.composes) ? `${bcEsc(card.sens)} — ${bcEsc(card.composes)}` : bcEsc(card.sens);
  const exRuby = card.exempleRuby ? card.exempleRuby : bcEsc(card.exempleJp || "");
  const footName = bcCardName(card);
  const footNote = card.keigo ? "keigo · " + (typeof card.keigo === "string" && card.keigo.trim() ? card.keigo.trim().toLowerCase() : "honorifique") : (BC_TIER_NOTE[card.tier] || "");
  const vNotionHTML = opts.hideNotion
    ? `<div class="bc-v-notion bc-masked-zone">？？？</div>`
    : `<div class="bc-v-notion${opts.blurNotion ? " bc-blur" : ""}">${bcEsc(card.title)}</div>`;
  const vReadingHTML = opts.hideReading
    ? `<div class="bc-v-reading bc-masked-zone">？？？</div>`
    : `<div class="bc-v-reading${opts.blurReading ? " bc-blur" : ""}">${bcEsc(card.reading)}</div>`;
  return `<div class="bc-card" style="${bcCardVars(card)}">${bcStarHTML(card)}<div class="bc-panel">
    <div class="bc-v-band">
      <div class="bc-v-txt">
        ${vNotionHTML}
        ${vReadingHTML}
      </div>
      <div class="bc-v-mini">${bcArtHTML(card, true)}</div>
    </div>
    <div class="bc-v-body">
      <div class="bc-sec-label">SENS</div>
      <div class="bc-sens${opts.blurSens ? " bc-blur" : ""}">${sensHTML}</div>
      ${opts.hideExemple ? "" : `<div class="bc-ex-block${opts.blurExemple ? " bc-blur" : ""}">
        <div class="bc-sec-label">EXEMPLE</div>
        <div class="bc-ex-jp">${exRuby}</div>
        <div class="bc-ex-fr">${bcEsc(card.exempleFr)}</div>
      </div>`}
      <div class="bc-v-spacer"></div>
      <div class="bc-v-foot"><span class="bc-dot"></span>${bcEsc(footName)} — ${bcEsc(footNote)}</div>
    </div>
  </div></div>`;
}
/* Carte recto/verso retournable au toucher. */
function cardFlipHTML(card) {
  return `<div class="bc-flip"><div class="bc-flip-inner">
    <div class="bc-face bc-front">${cardRectoHTML(card)}</div>
    <div class="bc-face bc-back">${cardVersoHTML(card)}</div>
  </div></div>`;
}

/* ── Ouverture façon Pocket ─────────────────────────────────────── */
let boosterCeremony = null; // { cards, catId, stage: 'pack'|'card'|'recap', idx, flipped }
function openBoosterCeremony(cards, catId) {
  boosterCeremony = { cards, catId, stage: "pack", idx: 0, flipped: false };
  $("#booster-overlay").classList.remove("hidden");
  renderBoosterCeremony();
}
function closeBoosterCeremony() {
  $("#booster-overlay").classList.add("hidden");
  boosterCeremony = null;
  renderBoosters();
}
function renderBoosterCeremony() {
  const box = $("#booster-content");
  if (!box || !boosterCeremony) return;
  const cer = boosterCeremony;
  if (cer.stage === "pack") {
    box.innerHTML = `
      <div class="bst-ceremony-pack" id="bst-ceremony-pack">${boosterPackHTML(cer.catId, "ceremony")}</div>
      <p class="bst-hint">Touche le paquet pour le déchirer !</p>`;
    $("#bst-ceremony-pack").addEventListener("click", () => {
      const slot = $("#bst-ceremony-pack .bpack-slot");
      if (!slot || slot.classList.contains("tearing")) return;
      slot.classList.add("tearing");
      setTimeout(() => { if (boosterCeremony) { boosterCeremony.stage = "card"; renderBoosterCeremony(); } }, 700);
    });
    return;
  }
  if (cer.stage === "card") {
    const card = cer.cards[cer.idx];
    const last = cer.idx === cer.cards.length - 1;
    box.innerHTML = `
      <p class="bst-progress">Carte ${cer.idx + 1} / ${cer.cards.length}${card.tier === "legendaire" ? " — ✨ LÉGENDAIRE ✨" : card.tier === "rare" ? " — ⭐ rare !" : ""}</p>
      <div class="bst-ceremony-card ${card.tier === "legendaire" ? "glow-legendaire" : card.tier === "rare" ? "glow-rare" : ""}">${cardFlipHTML(card)}</div>
      <p class="bst-hint">${cer.flipped ? (last ? "Touche la carte pour voir le récapitulatif" : "Touche la carte pour passer à la suivante") : "Touche la carte pour la retourner"}</p>
      <button class="buy-btn bst-skip" id="bst-skip-opening">Passer l'ouverture »</button>`;
    const flip = box.querySelector(".bc-flip");
    if (cer.flipped) flip.classList.add("flipped");
    flip.addEventListener("click", () => {
      if (!boosterCeremony) return;
      if (!boosterCeremony.flipped) { boosterCeremony.flipped = true; renderBoosterCeremony(); }
      else if (last) { boosterCeremony.stage = "recap"; renderBoosterCeremony(); }
      else { boosterCeremony.idx += 1; boosterCeremony.flipped = false; renderBoosterCeremony(); }
    });
    $("#bst-skip-opening").addEventListener("click", () => { if (boosterCeremony) { boosterCeremony.stage = "recap"; renderBoosterCeremony(); } });
    return;
  }
  // Récapitulatif : les 5 cartes rejoignent le classeur.
  box.innerHTML = `
    <p class="bst-progress">🎉 Ton ouverture — ${cer.cards.length} nouvelle(s) carte(s) !</p>
    <div class="bst-recap-grid">
      ${cer.cards.map(c => `<div class="bst-recap-mini">${cardMiniHTML(c)}<span class="bst-recap-name">${bcEsc(c.title)}</span></div>`).join("")}
    </div>
    <p class="bst-hint">Ces cartes rejoignent ton classeur — et tes prochains tests de la Bibliothèque pourront les utiliser.</p>
    <div class="bst-recap-btns">
      <button class="buy-btn" id="bst-recap-classeur">${icon("book")} Voir mon classeur</button>
      <button class="buy-btn replay" id="bst-recap-close">Fermer</button>
    </div>`;
  $("#bst-recap-close").addEventListener("click", closeBoosterCeremony);
  $("#bst-recap-classeur").addEventListener("click", () => { closeBoosterCeremony(); showScreen("collection"); });
}
$("#btn-close-booster").addEventListener("click", closeBoosterCeremony);

/* ── Classeur (Collection) ──────────────────────────────────────── */
/* (L'onglet de catégorie du Classeur est désormais PAR SET :
   collectionTabBySet, voir renderCollection — albums par set.) */
/* Étoile de maîtrise au format mini (album) : ★ pleine, ☆ creuse si
   fragilisée — même source que bcStarHTML (la carte grand format). */
function bcMiniStarHTML(card) {
  if (!card || !card.id) return "";
  const s = cardStatsOf(card.id);
  if (!s || !s.mastered) return "";
  return s.fragile ? `<span class="bc-mini-star fragile" title="Maîtrise fragilisée">☆</span>` : `<span class="bc-mini-star" title="Carte maîtrisée">★</span>`;
}
function cardMiniHTML(card) {
  const c = BC_CATS[card.cat] || BC_CATS.vocabulaire;
  return `<div class="bc-mini" style="${bcCardVars(card)}">
    ${bcMiniStarHTML(card)}
    <div class="bc-mini-band">${c.label}</div>
    <div class="bc-mini-window">${bcArtHTML(card, true)}</div>
    <div class="bc-mini-name">${bcEsc(bcCardName(card).toUpperCase())}</div>
    <div class="bc-mini-notion">${bcEsc(card.title)}</div>
    <div class="bc-mini-num">N° ${String(card.num || 0).padStart(3, "0")}</div>
  </div>`;
}
/* Image en silhouette : le sprite en noir complet ; si elle n'est pas
   sourcée (PNJ), un « ? » doré prend le relais. */
function bcSilhouetteArtHTML(card) {
  return card.npc && card.npc.img
    ? `<span class="bc-npcwrap"><span class="bc-npcinitial">?</span><img class="bc-npcimg silhouette" src="assets/${bcEsc(card.npc.img)}" alt="" onerror="this.remove()"></span>`
    : (card.poke && card.poke.dex ? `<img class="bc-sprite silhouette" src="${SPR}/${card.poke.dex}.png" alt="">` : `<span class="bc-npcinitial solo">?</span>`);
}
/* Mini d'une carte OBTENUE mais pas encore maîtrisée (2026-12-02) :
   le nom du Pokémon et la notion sont LISIBLES, mais l'image reste
   en silhouette — la couleur entière ne se révèle qu'à la maîtrise. */
function cardMiniSilhouetteHTML(card) {
  const c = BC_CATS[card.cat] || BC_CATS.vocabulaire;
  return `<div class="bc-mini unmastered" style="${bcCardVars(card)}">
    <div class="bc-mini-band">${c.label}</div>
    <div class="bc-mini-window">${bcSilhouetteArtHTML(card)}</div>
    <div class="bc-mini-name">${bcEsc(bcCardName(card).toUpperCase())}</div>
    <div class="bc-mini-notion">${bcEsc(card.title)}</div>
    <div class="bc-mini-num">N° ${String(card.num || 0).padStart(3, "0")}</div>
  </div>`;
}
function collectionMiniHTML(card) {
  const owned = cardsOwnedSet().has(card.id);
  if (owned) {
    // Album en 3 états (2026-12-02) : maîtrisée = couleur + étoile ;
    // obtenue non maîtrisée = silhouette, nom et notion lisibles.
    return cardIsMastered(card.id)
      ? `<button class="col-mini owned mastered" data-card-view="${bcEsc(card.id)}">${cardMiniHTML(card)}</button>`
      : `<button class="col-mini owned" data-card-view="${bcEsc(card.id)}">${cardMiniSilhouetteHTML(card)}</button>`;
  }
  const c = BC_CATS[card.cat] || BC_CATS.vocabulaire;
  // NON OBTENUE (changement du joueur, 2026-12-02 11:14) : plus de
  // silhouette du Pokémon — la fenêtre d'illustration affiche un
  // grand « ? », et NI le nom NI la notion n'apparaissent (leurs
  // divs sont ABSENTES du DOM, pas seulement masquées). Restent,
  // comme avant : le cadre et le bandeau de catégorie, et le
  // numéro de la carte dans le set.
  return `<div class="col-mini locked" style="${bcCardVars(card)}">
    <div class="bc-mini-band">${c.label}</div>
    <div class="bc-mini-window"><span class="bc-unknown" aria-hidden="true">?</span></div>
    <div class="bc-mini-num">N° ${String(card.num || 0).padStart(3, "0")}</div>
  </div>`;
}
/* Section « Trophées » du Classeur, pour le set affiché : titre
   « Maître de <set> » en en-tête si le set est entièrement
   maîtrisé ; par famille (Collection / Maîtrise / Spéciaux),
   débloqués en couleur avec leur date, verrouillés en gris avec
   la progression réelle « x/seuil » recalculée à chaque rendu
   depuis la collection et cardStats (les définitions portent la
   valeur courante, voir trophyDefs). */
function renderTrophiesSection(set, targetEl) {
  const el = targetEl || $("#collection-trophies");
  if (!el) return;
  if (!cardCatalogue()) { el.innerHTML = ""; return; }
  const defs = trophyDefs(set);
  const unlocked = trophyUnlockedFor(set);
  const titleLine = unlocked[`s${set}-mas-set-complet`] ? `<p class="trophy-title-line">👑 Maître de ${bcEsc(bcSetName(set) || ("Set " + set))}</p>` : "";
  el.innerHTML = `<div class="card trophies-card"><h3>🏆 Trophées — Set ${set}${bcSetName(set) ? ` « ${bcEsc(bcSetName(set))} »` : ""}</h3>${titleLine}${["Collection", "Maîtrise", "Spéciaux"].map(fam => {
    const rows = defs.filter(d => d.fam === fam);
    if (!rows.length) return "";
    return `<h4 class="trophy-fam-head">${fam}</h4>` + rows.map(d => {
      const u = unlocked[d.id];
      if (u) {
        const dt = new Date(u);
        const ds = isNaN(dt) ? "" : dt.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Tokyo" });
        return `<div class="trophy-row unlocked"><span class="trophy-ico">🏆</span><span class="trophy-main"><strong>${bcEsc(d.label)}</strong><small>${bcEsc(trophyRewardText(d))}</small></span><span class="trophy-date">${ds}</span></div>`;
      }
      return `<div class="trophy-row locked"><span class="trophy-ico">🔒</span><span class="trophy-main"><strong>${bcEsc(d.label)}</strong><small>${bcEsc(trophyRewardText(d))}</small></span><span class="trophy-prog">${Math.min(d.val, d.seuil)}/${d.seuil}</span></div>`;
    }).join("");
  }).join("")}</div>`;
}
/* ═══ BIBLIOTHÈQUE ÉPURÉE (2026-12-02) ═══
   Modale Examen, modale de choix du mode de révision, écran
   Trophées autonome — ouverts depuis la grille de la Bibliothèque
   (voir openLieu). L'examen se rend dans #exam-slot (dans la
   modale) via le renderExam habituel, repli par défaut à
   l'ouverture ; la révision liste les 5 modes et toucher un mode
   lance startRevision avec ce mode. */
function openExamModal() {
  examFoldOpen = false; examHistOpen = false; // résultats clos REPLIÉS à l'ouverture (défaut)
  renderExam();
  $("#exam-overlay").classList.remove("hidden");
}
function openRevModes() {
  const pool = revisionPool();
  const box = $("#revmodes-content");
  if (!revisionOwnedAll().length) {
    box.innerHTML = `<p>🔁 <strong>Révision libre</strong> — entraîne-toi sur tes cartes quand tu veux, façon Anki, sans enjeu.</p>
      <p class="exam-note">Ta collection est encore vide : ouvre des boosters au ${SHOP_NAME} pour récolter des cartes, puis reviens t'entraîner ici librement.</p>`;
  } else if (!pool.length) {
    // Aucun set coché (ou aucune carte dans les sets cochés) : le
    // sélecteur reste accessible, mais aucun mode ne se lance.
    box.innerHTML = `<p>🔁 <strong>Révision libre</strong> — entraîne-toi sur tes cartes quand tu veux, façon Anki, sans enjeu.</p>
      ${revisionSetsHTML()}
      <p class="exam-note"><strong>Aucun set coché</strong> (ou aucune carte possédée dans les sets cochés) : coche au moins un set ci-dessus pour pouvoir réviser.</p>`;
    bindRevisionSets(box, openRevModes);
  } else {
    const masteredCount = pool.filter(c => cardIsMastered(c.id)).length;
    const sessionPool = revisionSessionPool();
    box.innerHTML = `${revisionSetsHTML()}
      <p class="exam-note">Entraînement sans enjeu, illimité : aucune récompense, juste le plaisir de réviser. Des cartes des sets cochés de ta collection sortent au hasard — les « À revoir » reviennent jusqu'à ce que tu les saches.</p>
      ${masteredCount > 0 ? revisionMasteryCardHTML(masteredCount) : ""}
      ${revisionCountHTML(sessionPool.length)}
      <p class="rev-session-count"><span>Cartes dans la séance</span><strong id="rev-session-count">${revisionEffectiveCount(sessionPool.length)}</strong></p>
      <p class="exam-note"><strong>Choisis ton mode :</strong></p>
      <div class="biblio-mode-list">
      ${REV_MODES.map(m => `<button type="button" class="biblio-mode-btn" data-bibliomode="${m.id}">
        <span class="biblio-mode-label">${m.label}</span>
        <span class="biblio-mode-desc">${m.desc}</span>
      </button>`).join("")}
      </div>`;
    bindRevisionSets(box, openRevModes);
    bindRevisionMastery(box, openRevModes);
    bindRevisionCount(box, openRevModes);
    box.querySelectorAll("[data-bibliomode]").forEach(b => b.addEventListener("click", () => {
      revisionMode = b.dataset.bibliomode;
      $("#revmodes-overlay").classList.add("hidden");
      startRevision();
    }));
  }
  $("#revmodes-overlay").classList.remove("hidden");
}
/* Écran Trophées (passage de set, 2026-12-02) : un panneau PAR SET
   présent au catalogue, empilés du plus récent au plus ancien —
   même esprit que les albums du Classeur. Le panneau du set EN
   COURS est ouvert par défaut ; les autres sont repliés derrière
   un en-tête cliquable (nom du set + nombre de trophées débloqués). */
let tropheeOpenSet = null; // set dont le panneau est ouvert (null = défaut : set en cours)
function renderTropheesScreen() {
  const box = $("#trophees-full");
  if (!box) return;
  if (!cardCatalogue()) { box.innerHTML = ""; return; }
  const sets = trophySets().slice().sort((a, b) => b - a);
  const cur = bcDisplaySet();
  if (tropheeOpenSet === null || !sets.some(s => String(s) === String(tropheeOpenSet))) tropheeOpenSet = cur;
  box.innerHTML = sets.map(s => {
    const defs = trophyDefs(s);
    const un = trophyUnlockedFor(s);
    const nb = defs.filter(d => un[d.id]).length;
    const open = String(s) === String(tropheeOpenSet);
    return `<div class="trophy-set-block" data-trophy-set="${bcEsc(s)}">
      <button type="button" class="album-head" data-trophy-toggle="${bcEsc(s)}" aria-expanded="${open}">
        <span class="album-head-title">🏆 ${bcEsc(bcSetLabel(s))}</span>
        <span class="album-head-prog">${nb}/${defs.length} trophées</span>
        <span class="album-chevron" aria-hidden="true">${open ? "▾" : "▸"}</span>
      </button>
      <div class="trophy-set-body${open ? "" : " hidden"}" data-trophy-body="${bcEsc(s)}"></div>
    </div>`;
  }).join("");
  for (const s of sets) renderTrophiesSection(s, box.querySelector(`[data-trophy-body="${CSS.escape(String(s))}"]`));
  box.querySelectorAll("[data-trophy-toggle]").forEach(b => b.addEventListener("click", () => { tropheeOpenSet = b.dataset.trophyToggle; renderTropheesScreen(); }));
}
$("#btn-close-exam").addEventListener("click", () => $("#exam-overlay").classList.add("hidden"));
$("#btn-close-classroom").addEventListener("click", () => { examClassroomDismissed = true; renderExamClassroom(); });
$("#btn-close-revmodes").addEventListener("click", () => $("#revmodes-overlay").classList.add("hidden"));
$("#trophees-back-top").addEventListener("click", () => openLieu("bibliotheque"));
$("#trophees-back-bottom").addEventListener("click", () => openLieu("bibliotheque"));

/* ── Classeur : ALBUMS PAR SET (passage de set, 2026-12-02) ──────
   L'écran devient une LISTE D'ALBUMS, un par set présent au
   catalogue, du plus récent au plus ancien. Le set le plus récent
   est OUVERT par défaut ; les albums plus anciens sont des
   sections repliables FERMÉES par défaut (en-tête cliquable : nom
   du set + progression « x/total collectionnées · y maîtrisées »).
   Chaque album garde le rendu historique : onglets de catégories,
   grille des cartes du set (« ? » pour les non obtenues),
   compteurs Collection/Maîtrise DU SET. L'album ouvert porte les
   ids historiques #collection-tabs / #collection-grid. */
let albumOpenSet = null;            // set dont l'album est ouvert (null = défaut : le plus récent)
const collectionTabBySet = {};      // onglet de catégorie par set (défaut « toutes »)
function renderCollection() {
  const countEl = $("#collection-count"), noteEl = $("#collection-note"), albumsEl = $("#collection-albums");
  if (!countEl || !albumsEl) return;
  const catalogue = cardCatalogue();
  if (!catalogue) {
    countEl.textContent = "Le classeur est encore vide";
    noteEl.textContent = "Le catalogue du Set 1 arrive bientôt — le MJ le prépare. Les boosters s'achèteront au Bazar du village.";
    albumsEl.innerHTML = "";
    return;
  }
  checkTrophies(); // ouverture du Classeur : tout déblocage frais est daté et crédité avant l'affichage (rétroactivité comprise)
  const owned = cardsOwnedSet();
  const setsDesc = bcSetList().slice().sort((a, b) => String(b).localeCompare(String(a), undefined, { numeric: true }));
  if (albumOpenSet === null || (albumOpenSet !== "__aucun__" && !setsDesc.some(s => String(s) === String(albumOpenSet)))) albumOpenSet = setsDesc[0];
  const totOwned = catalogue.filter(c => owned.has(c.id)).length;
  const totMastered = catalogue.filter(c => owned.has(c.id) && cardIsMastered(c.id)).length;
  countEl.textContent = `Collection ${totOwned} / ${catalogue.length} · Maîtrise ${totMastered} / ${catalogue.length} — tous sets confondus`;
  noteEl.textContent = P.cards && P.cards.totalDrawn ? `${P.cards.totalDrawn} carte(s) tirée(s) depuis le début — aucun doublon, jamais.` : "Ouvre ton premier booster au Bazar du village !";
  const tabs = [{ id: "toutes", label: "Toutes" }, { id: "vocabulaire", label: "Vocabulaire" }, { id: "kanji", label: "Kanji" }, { id: "grammaire", label: "Grammaire" }];
  albumsEl.innerHTML = setsDesc.map(s => {
    const cards = bcSetCards(s);
    const ownedCount = cards.filter(c => owned.has(c.id)).length;
    const masteredCount = cards.filter(c => owned.has(c.id) && cardIsMastered(c.id)).length;
    const open = String(s) === String(albumOpenSet);
    const tab = collectionTabBySet[String(s)] || "toutes";
    const shown = tab === "toutes" ? cards : cards.filter(c => c.cat === tab);
    return `<div class="album-block" data-album-set="${bcEsc(s)}">
      <button type="button" class="album-head" data-album-toggle="${bcEsc(s)}" aria-expanded="${open}">
        <span class="album-head-title">📚 ${bcEsc(bcSetLabel(s))}${String(s) === String(bcCurrentSet()) ? ` <span class="album-current-tag">set en cours</span>` : ""}</span>
        <span class="album-head-prog">${ownedCount}/${cards.length} collectionnées · ${masteredCount} maîtrisée${masteredCount > 1 ? "s" : ""}</span>
        <span class="album-chevron" aria-hidden="true">${open ? "▾" : "▸"}</span>
      </button>
      ${open ? `<div class="album-body">
        <div class="collection-tabs"${open ? ` id="collection-tabs"` : ""}>
          ${tabs.map(t => {
            const sub = t.id === "toutes" ? cards : cards.filter(c => c.cat === t.id);
            const subOwned = sub.filter(c => owned.has(c.id)).length;
            return `<button class="col-tab ${tab === t.id ? "active" : ""}" data-coltab="${t.id}" data-coltab-set="${bcEsc(s)}">${t.label}<span class="col-tab-count">${subOwned}/${sub.length}</span></button>`;
          }).join("")}
        </div>
        <div class="collection-grid"${open ? ` id="collection-grid"` : ""}>
          ${shown.length ? shown.map(collectionMiniHTML).join("") : `<p class="empty-note">Aucune carte dans cette catégorie pour ce set.</p>`}
        </div>
      </div>` : ""}
    </div>`;
  }).join("");
  albumsEl.querySelectorAll("[data-album-toggle]").forEach(b => b.addEventListener("click", () => {
    albumOpenSet = String(albumOpenSet) === String(b.dataset.albumToggle) ? "__aucun__" : b.dataset.albumToggle;
    renderCollection();
  }));
  albumsEl.querySelectorAll("[data-coltab]").forEach(b => b.addEventListener("click", () => { collectionTabBySet[String(b.dataset.coltabSet)] = b.dataset.coltab; renderCollection(); }));
  albumsEl.querySelectorAll("[data-card-view]").forEach(b => b.addEventListener("click", () => openCardView(b.dataset.cardView)));
}
function openCardView(cardId) {
  const card = bcCardById(cardId);
  if (!card) return;
  if (!cardsOwnedSet().has(cardId)) {
    // Carte NON obtenue (même règle que l'album, 2026-12-02) : la
    // fiche plein écran — si elle est atteinte — ne révèle RIEN :
    // un grand « ? » dans la fenêtre, bandeau de catégorie et
    // numéro du set seulement ; aucun sprite/silhouette, aucun
    // nom, aucune notion, aucun sens ni exemple dans le DOM.
    const c = BC_CATS[card.cat] || BC_CATS.vocabulaire;
    $("#cardview-content").innerHTML = `
    <div class="cardview-wrap"><div class="col-mini locked cardview-unknown" style="${bcCardVars(card)}">
      <div class="bc-mini-band">${c.label}</div>
      <div class="bc-mini-window"><span class="bc-unknown" aria-hidden="true">?</span></div>
      <div class="bc-mini-num">N° ${String(card.num || 0).padStart(3, "0")}</div>
    </div>
    <p class="bst-hint">Carte pas encore obtenue — elle se révélera quand tu la tireras dans un booster.</p></div>`;
    $("#card-overlay").classList.remove("hidden");
    return;
  }
  $("#cardview-content").innerHTML = `
    <div class="cardview-wrap">${cardFlipHTML(card)}</div>
    <p class="bst-hint">Touche la carte pour la retourner — ${bcEsc(card.title)} · N° ${String(card.num || 0).padStart(3, "0")}</p>`;
  $("#card-overlay").classList.remove("hidden");
  const flip = $("#cardview-content .bc-flip");
  flip.addEventListener("click", () => flip.classList.toggle("flipped"));
}
$("#btn-close-cardview").addEventListener("click", () => $("#card-overlay").classList.add("hidden"));

/* Rendu du HUB du Bazar : le titre et les libellés de retour
   dérivent de la constante SHOP_NAME (un seul endroit pour renommer
   le carrefour), et l'illustration du bouton BOOSTERS reprend le
   visuel d'un paquet du set en cours (gabarit boosterPackHTML,
   variante Mixte — celle qui porte Kibagon), mis à l'échelle par le
   CSS de la zone d'art. Rendu à chaque renderShop : le paquet suit
   le set affiché, sans état à maintenir. */
function renderShopHub() {
  const t = $("#shop-hub-title"); if (t) t.textContent = SHOP_NAME;
  $$("[data-shop-back]").forEach(b => { b.textContent = `← Retour au ${SHOP_NAME}`; });
  const art = $("#hub-pack-art");
  if (art) art.innerHTML = boosterPackHTML("mixte", "hub");
}
function renderShop() {
  renderShopHub();
  renderBoosters();
  renderShopReady();
  renderShopPending();
  renderShopFete();
  renderShopVouchers();
  /* Placement de la carte Fête (demande du joueur, 2026-12-04) :
     tout en BAS de la vue Apartés par défaut ; tout en HAUT quand
     une Fête est en préparation (feteRequest en attente). */
  { const fb = $("#shop-fete"), view = $("#shop-view-apartes");
    if (fb && view) { if (P.feteRequest && !fetePrete()) { const anchor = $("#shop-ready"); if (anchor) view.insertBefore(fb, anchor); } else view.appendChild(fb); } }
  $("#shop-list").innerHTML = visibleOffers().slice().sort((a, b) => aparteEffectivePrice(a).price - aparteEffectivePrice(b).price).map(o => {
    const imp = residentById(o.imposed);
    // TRI PAR AFFINITÉ (demande du joueur, 2027-01-02) : les
    // partenaires sont triés par niveau d'entente SECRET avec le
    // Pokémon qui propose l'aparté — meilleures relations en
    // premier, plus mauvaises en dernier (à égalité, l'ordre
    // d'origine est conservé). Le niveau n'est jamais affiché :
    // seul l'ordre parle.
    const partners = MJ.residents.filter(r => r.id !== o.imposed && r.status === "resident") // apartés : résidents « resident » seulement (les partis n'y figurent pas) ; choix libre parmi eux
      .slice().sort((a, b) => relationLevel(o.imposed, b.id) - relationLevel(o.imposed, a.id));
    // Partenaire par défaut (2026-12-02) : le premier dont l'état
    // n'est PAS « vu » — la carte s'ouvre sur une proposition
    // fraîche quand il en existe une (à défaut, le premier
    // partenaire, comme avant).
    const sel = shopSelection[o.id] && partners.some(r => r.id === shopSelection[o.id]) ? shopSelection[o.id]
      : (partners.find(r => aparteStateFor(o, r.id).etat !== "vu") || partners[0])?.id;
    shopSelection[o.id] = sel;
    const st = aparteStateFor(o, sel);
    // Prix de la carte : le prix FIXE du palier (25/40/65/95 —
    // rééquilibrage 2026-12-03, progressivité abolie le même soir).
    // C'est ce prix — recalculé à la demande — qui sera débité.
    const tier = offerTier(o);
    const eff = aparteEffectivePrice(o);
    // Le titre affiché est celui de la scène RÉELLEMENT livrée pour
    // le duo sélectionné quand un script stock se résout (ou celui
    // de la livraison MJ en attente) — jamais un titre qui joue une
    // autre scène au clic.
    const titreCarte = st.stock ? st.stock.script.title : (st.ready ? st.ready.title : o.title);
    const badge = {
      pret: `<span class="scene-badge ready">${icon("curtains")} Prêt à regarder — il t'attend ci-dessus</span>`,
      vu: `<span class="scene-badge ready">${icon("heart-scale")} Déjà dans tes Archives — à revoir dans l'onglet Archives</span>`,
      encours: `<span class="scene-badge pending">${icon("hourglass")} Demande déjà envoyée — le MJ écrit la scène</span>`,
      stock: `<span class="scene-badge ready">${icon("curtains")} Scène déjà écrite — livraison immédiate</span>`,
      demande: `<span class="scene-badge pending">${icon("book")} Sur demande — le MJ écrira ce duo de son côté</span>`
    }[st.etat];
    const bouton = {
      pret: `<button class="buy-btn" data-request="${o.id}">${icon("curtains")} Regarder cet aparté</button>`,
      vu: `<button class="buy-btn replay" data-goto-souvenirs="1">Voir dans mes Archives</button>`,
      encours: `<button class="buy-btn" data-request="${o.id}">${icon("hourglass")} Demande en cours…</button>`,
      stock: `<button class="buy-btn" data-request="${o.id}">Demander cet aparté — ${eff.price} Potins ${icon("curtains")}</button>`,
      demande: `<button class="buy-btn" data-request="${o.id}">Demander cet aparté — ${eff.price} Potins</button>`
    }[st.etat];
    return `<div class="aparte-card">
      <h4>« ${titreCarte} »</h4>
      <div class="aparte-imposed">
        <img src="${officialArt(imp.dex)}" alt="${imp.name}">
        <span><strong>${imp.name}</strong><br><small>proposé par le MJ — choisis LIBREMENT son partenaire de scène :</small></span>
        <span class="aparte-price">${eff.price} ${icon("potins")}</span>
      </div>
      <div class="partner-row">
        ${partners.map(r => `<button class="partner-chip ${r.id === sel ? "selected" : ""}${hasOpenFil(r.id) ? " has-fil" : ""}" data-offer="${o.id}" data-partner="${r.id}"${hasOpenFil(r.id) ? ` title="Un fil est en cours avec ce Pokémon"` : ""}><img src="${villageSprite(r.dex)}" alt="">${r.name}${hasOpenFil(r.id) ? `<span class="chip-fil-badge">💬</span>` : ""}</button>`).join("")}
      </div>
      ${badge}
      ${tier === 25 && (P.freeAparte25 || 0) > 0 && (st.etat === "demande" || st.etat === "stock") ? `<p class="trophy-credit-line">🎁 <strong>Aparté offert disponible</strong> (crédit de trophée, palier 25) — cette demande ne te coûtera aucun Potin.</p>` : ""}
      ${bouton}
    </div>`;
  }).join("");
  $$("#shop-list .partner-chip").forEach(ch => ch.addEventListener("click", () => { shopSelection[ch.dataset.offer] = ch.dataset.partner; renderShop(); }));
  $$("#shop-list [data-request]").forEach(b => b.addEventListener("click", () => requestAparte(b.dataset.request)));
  $$("#shop-list [data-goto-souvenirs]").forEach(b => b.addEventListener("click", () => switchVTab("souvenirs")));
}
/* Sections « prêts » et « en cours » de la boutique. */
function renderShopReady() {
  const box = $("#shop-ready"); if (!box) return;
  // Désencombrement (demande du joueur, 2026-12-01) : seuls les
  // apartés PAS ENCORE regardés restent à la boutique — les
  // regardés vivent dans l'onglet Souvenirs, et il n'y a plus
  // aucun bouton « Rejouer » ici.
  const prets = (P.readyApartes || []).filter(r => !r.watched);
  box.innerHTML = prets.length ? `
    <h4 class="shop-section-title">${icon("curtains")} Apartés prêts à regarder</h4>
    ${prets.map(r => `<div class="aparte-card ready-card">
      <h4>« ${r.title} »</h4>
      <p class="res-meta">${duoNames(r.firstId, r.secondId)} · livré par le MJ, il t'attendait !${aparteFinalPrice(r) != null ? ` · prix final : ${aparteFinalPrice(r)} Potins` : ""}</p>
      <button class="buy-btn" data-ready-play="${r.id}">${icon("curtains")} Regarder</button>
    </div>`).join("")}` : "";
  box.querySelectorAll("[data-ready-play]").forEach(b => b.addEventListener("click", () => playReadyAparte(b.dataset.readyPlay)));
}
function renderShopPending() {
  const box = $("#shop-pending"); if (!box) return;
  const demandes = P.pendingApartes || [];
  box.innerHTML = demandes.length ? `
    <img class="okuba-deco-sm" src="assets/okuba/okuba-15.png" alt="" aria-hidden="true">
    <h4 class="shop-section-title">${icon("hourglass")} Demandes en cours</h4>
    ${demandes.map(p => `<div class="aparte-card pending-card">
      <h4>« ${p.title} »</h4>
      <p class="res-meta">${duoNames(p.firstId, p.secondId)} · ${typeof p.pricePaid === "number" ? p.pricePaid : p.tier} ${icon("potins")} payés · demandée le ${new Date(p.requestedAt).toLocaleDateString("fr-FR", { timeZone: "Asia/Tokyo" })}</p>
      <span class="scene-badge pending">${icon("book")} Le MJ écrit la scène de son côté — tu seras prévenu quand elle sera prête</span>
    </div>`).join("")}` : "";
}
/* Le cœur du mode demande : débit immédiat, puis livraison immédiate
   (stock) ou envoi de la demande au MJ (aparte_request). */
function requestAparte(offerId) {
  // L'offre peut venir de la sélection tirée dans le bassin
  // (P.shopSelection, mode bassin) ou des offres publiées (repli).
  const o = visibleOffers().find(x => x.id === offerId) || MJ.shop.offers.find(x => x.id === offerId);
  const partner = shopSelection[offerId];
  // Jamais de clic sans réaction (retour du joueur, 2026-12-01) :
  // chaque issue de ce gestionnaire affiche un message visible.
  if (!o) { toast("⚠️ Cette offre n'est plus à la boutique — Okuba la remettra peut-être plus tard."); return; }
  if (!partner) { toast("👆 Choisis d'abord le partenaire de scène : touche un Pokémon dans la rangée de cet aparté."); return; }
  const st = aparteStateFor(o, partner);
  if (st.etat === "vu") { toast("📖 Cette scène est déjà dans tes Archives — tu peux la revoir dans l'onglet Archives du village."); return; }
  if (st.etat === "pret") { playReadyAparte(st.ready.id); return; }
  if (st.etat === "encours") { toast("⏳ Cette demande est déjà chez le MJ — encore un peu de patience."); return; }
  // Prix RÉELLEMENT débité, recalculé à l'instant de la demande
  // (prix FIXE du palier — jamais le prix affiché, qui peut dater
  // d'un rendu plus ancien). Crédit « aparté offert » (trophée Set
  // complet — maîtrise) : consommé à la demande d'un aparté de
  // PALIER 25 — AUCUN débit dans ce cas.
  const tier = offerTier(o);
  const eff = aparteEffectivePrice(o);
  const useFreeAparte = tier === 25 && (typeof P.freeAparte25 === "number" ? P.freeAparte25 : 0) > 0;
  const pricePaid = useFreeAparte ? 0 : eff.price;
  if (!useFreeAparte && P.potins < pricePaid) { toast(`🪙 Il te manque ${pricePaid - P.potins} Potins. Les missions et la salle sont tes amies…`); return; }
  if (useFreeAparte) P.freeAparte25 -= 1;
  else { P.potins -= pricePaid; registerPaidAparte(); } // débit immédiat, comme un achat (registerPaidAparte : no-op depuis les prix fixes)
  if (st.etat === "stock") {
    const sc = st.stock.script;
    P.readyApartes.push({
      id: "stock-" + st.stock.scriptId,
      title: sc.title, firstId: o.imposed, secondId: partner, tier, pricePaid,
      script: { title: sc.title, pair: [...sc.pair], lines: sc.lines },
      readyAt: new Date().toISOString(), watched: false, fromStock: true
    });
    // Pas de aparte_request : rien à écrire pour le MJ. L'achat est
    // journalisé comme avant (instant: true = livraison immédiate).
    logInput("achat_aparte", { offer: offerId, scriptId: st.stock.scriptId, partner, price: pricePaid, instant: true, freeAparte: useFreeAparte });
    save(); renderBandeau(); renderShop(); renderHome();
    toast(useFreeAparte
      ? "🎬 Livré tout de suite : cette scène était déjà écrite — et OFFERTE par ton trophée (aucun Potin débité) ! Elle t'attend dans les apartés prêts de la boutique."
      : "🎬 Livré tout de suite : cette scène était déjà écrite ! Elle t'attend dans les apartés prêts de la boutique.", 5000);
    return;
  }
  const req = {
    id: "req-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    offerId, firstId: o.imposed, secondId: partner, tier, pricePaid, title: o.title,
    requestedAt: new Date().toISOString()
  };
  P.pendingApartes.push(req);
  logInput("aparte_request", { firstId: req.firstId, secondId: req.secondId, tier: req.tier, title: req.title, requestedAt: req.requestedAt, price: pricePaid, freeAparte: useFreeAparte });
  save(); renderBandeau(); renderShop(); renderHome();
  toast(useFreeAparte
    ? "🎭 Demande transmise à Okuba — aparté OFFERT par ton trophée : aucun Potin débité ! Le MJ écrira la scène de son côté."
    : "🎭 Demande transmise à Okuba ! Le MJ écrira la scène de son côté, à son rythme — tu seras prévenu quand elle sera prête.", 5200);
}
$("#btn-reroll").addEventListener("click", () => {
  const cost = MJ.shop.rerollCost;
  if (P.potins < cost) { toast("🪙 Pas assez de Potins pour relancer la sélection."); return; }
  P.potins -= cost;
  if (shopPoolMode()) {
    // Mode bassin : la relance est un VRAI nouveau tirage complet
    // (mêmes contraintes que le tirage initial) — si le hasard
    // redonne exactement la même sélection, on retire (borné)
    // pour que la relance change toujours quelque chose.
    const sig = sel => (sel || []).map(o => o.title + "|" + o.imposed + "|" + o.price).join("§");
    const before = sig(P.shopSelection);
    let drawn = drawShopSelection(), tries = 0;
    while (drawn && sig(drawn) === before && tries++ < 5) drawn = drawShopSelection();
    if (drawn) P.shopSelection = drawn;
  } else {
    P.shopOffset = (P.shopOffset + 2) % MJ.shop.offers.length;
  }
  logInput("reroll", { cost }); // dépense journalisée : la comptabilité des paliers du MJ voit les rerolls (audit d'équilibrage, 2026-12-01)
  save(); renderBandeau(); renderShop();
  toast("🔀 Nouvelle sélection à la boutique. Okuba n'a rien vu, évidemment.");
});
/* ═══════════════ FÊTE DU VILLAGE (2026-12-03, décision du joueur —
   deuxième dépense des Potins, réglée détail par détail avec lui ;
   spec : work/fete/spec-fete-village.md) ═══════════════════════
   50 Potins PAR RÉSIDENT PRÉSENT (décision du joueur,
   2026-12-04 ; 200 Potins à 4 résidents), achat libre à la
   Boutique (carte dédiée, ci-dessous) : débit immédiat + demande journalisée
   (kind fete_request) + P.feteRequest posé. Le MJ prépare la Fête
   de son côté (scène en montage avec tout le village + Okuba + un
   invité surprise, photos, titres honorifiques, jets de relations)
   — JAMAIS prête le jour de la commande : au plus tôt la journée
   de jeu suivante. Il la dépose dans P.readyFetes (mjRevision
   incrémenté, feteRequest soldé) ; un bouton « Démarrer la fête »
   apparaît alors sur l'ACCUEIL, et le joueur la visionne quand il
   veut (lecteur VN des apartés). En fin de visionnage : panneau
   photo de groupe (si liée) puis MESSAGE listant les paires qui se
   sont rapprochées (closerPairs écrit par le MJ — qualitatif,
   aucun chiffre). Après visionnage, la Fête rejoint l'album de
   souvenirs (rejouable) et la carte redevient achetable. Une seule
   Fête à la fois : en préparation OU prête non visionnée. */
const FETE_PRICE_PER_RESIDENT = 50;
const FETE_PRICE_CAP = 600;
/* PRIX DE LA FÊTE (décision du joueur, 2026-12-04 — REMPLACE les
   200 Potins fixes du 2026-12-03) : 50 Potins PAR RÉSIDENT PRÉSENT
   au moment de l'achat. Motivation : les revenus de missions
   grandissent avec le village, un prix fixe aurait fini dévalué ;
   le tarif par habitant grandit tout seul avec le village (à 4
   résidents, il vaut toujours 200 Potins). Comptage = celui du
   reste de l'appli : statut « resident » dans MJ.residents — les
   « parti » ne comptent jamais. Le bon de fête gratuite (visite
   surprise) reste à prix 0 : il ne passe PAS par ce calcul.
   PLAFOND (décision du joueur, 2026-12-20) : le total ne dépasse
   JAMAIS 600 — à 17 résidents, le calcul par habitant donnait 850,
   plus que les soldes du joueur. Le tarif par habitant reste
   visible sous le plafond (atteint à 12 résidents) ; au-delà, le
   prix est figé à 600 quel que soit le nombre de résidents. */
function feteResidentCount() {
  return ((MJ && MJ.residents) || []).filter(r => r.status === "resident").length;
}
function fetePrice() {
  return Math.min(FETE_PRICE_PER_RESIDENT * feteResidentCount(), FETE_PRICE_CAP);
}
/* PAIEMENT AU CHOIX (demande du joueur, 2026-12-18) : la Fête se
   paie, au choix du joueur au moment de la commande, TOUT en Potins,
   TOUT en Baies, ou MOITIÉ-MOITIÉ. TAUX DE CONVERSION : 1 Baie =
   1 Potin — aucun taux n'existait dans l'économie du jeu ; le prix
   nominal par habitant est donc le même dans les deux monnaies
   (50 par habitant), ce qui rend le moitié-moitié exact (le total,
   50 × N, est toujours pair). Le champ `price` figé dans la demande
   reste le TOTAL en équivalent Potins (le MJ le lit comme avant) ;
   le détail réel du paiement voyage dans `payMode`, `paidPotins`
   et `paidBaies`. Les soldes sont vérifiés dans la ou les devises
   choisies avant tout débit : refus propre, rien n'est prélevé. */
let fetePayMode = "potins";
function fetePaySplit(mode) {
  const total = fetePrice();
  if (mode === "baies") return { total, potins: 0, baies: total };
  if (mode === "mixte") { const p = Math.ceil(total / 2); return { total, potins: p, baies: total - p }; }
  return { total, potins: total, baies: 0 };
}
function fetePayParts(split) {
  const parts = [];
  if (split.potins > 0) parts.push(`${split.potins} Potins`);
  if (split.baies > 0) parts.push(`${split.baies} Baies`);
  return parts.join(" + ");
}
function fetePrete() {
  return (P.readyFetes || []).find(f => f && !f.watched) || null;
}
/* Carte dédiée de la Boutique : trois états pilotés par l'état
   partagé — achetable / en préparation / prête. Jamais de clic
   sans réaction (règle du joueur) : chaque bouton répond. */
function renderShopFete() {
  const box = $("#shop-fete"); if (!box || !P) return;
  if (fetePrete()) {
    box.innerHTML = `<div class="aparte-card fete-card">
      <h4>🎉 Fête du village</h4>
      <p class="res-meta">Ta fête est PRÊTE — tout le village t'attend.</p>
      <span class="scene-badge ready">${icon("curtains")} Prête à lancer, sur l'accueil</span>
      <button class="buy-btn" id="btn-fete-goto-home">Aller à l'accueil pour la lancer</button>
    </div>`;
    box.querySelector("#btn-fete-goto-home").addEventListener("click", () => showScreen("home"));
    return;
  }
  if (P.feteRequest) {
    box.innerHTML = `<div class="aparte-card fete-card">
      <h4>🎉 Fête du village</h4>
      <p class="res-meta">Commandée le ${new Date(P.feteRequest.requestedAt).toLocaleDateString("fr-FR", { timeZone: "Asia/Tokyo" })} · ${P.feteRequest.price === 0 ? "Échangé contre un bon de fête gratuite" : `${(typeof P.feteRequest.paidPotins === "number" || typeof P.feteRequest.paidBaies === "number") ? fetePayParts({ potins: P.feteRequest.paidPotins || 0, baies: P.feteRequest.paidBaies || 0 }) : `${P.feteRequest.price} Potins`} payés`}</p>
      <span class="scene-badge pending">${icon("hourglass")} En préparation chez le MJ — jamais prête le jour même : il lui faut le temps de tout préparer</span>
      <button class="buy-btn" id="btn-fete-wait">Fête en préparation…</button>
    </div>`;
    box.querySelector("#btn-fete-wait").addEventListener("click", () => toast("⏳ Le MJ prépare ta Fête de son côté — la scène, les photos, l'invité surprise… Tu seras prévenu quand elle sera prête, et le bouton « Démarrer la fête » apparaîtra sur l'accueil.", 5200));
    return;
  }
  const split = fetePaySplit(fetePayMode);
  box.innerHTML = `<div class="aparte-card fete-card">
    <h4>🎉 Fête du village</h4>
    <p class="res-meta">Une grande fête pour TOUT le village : tous les habitants, Okuba… et un <strong>invité surprise</strong> choisi par le MJ. Scène en montage, photo de groupe et photos volées pour ta Galerie, titres honorifiques pour les habitants — et peut-être des amitiés qui se resserrent.</p>
    <p class="res-meta">${icon("hourglass")} Le MJ la prépare de son côté : elle n'est <strong>jamais prête le jour de la commande</strong> (au plus tôt le lendemain).</p>
    <p class="res-meta">Tarif : ${FETE_PRICE_PER_RESIDENT} par habitant, plafond ${FETE_PRICE_CAP} — ${feteResidentCount()} habitant(s) au village = <strong>${fetePrice()}</strong>, payable au choix en Potins, en Baies ou moitié-moitié (1 Baie = 1 Potin).</p>
    <div class="fete-pay-modes" role="group" aria-label="Mode de paiement de la Fête">
      <button class="fete-pay-mode${fetePayMode === "potins" ? " sel" : ""}" data-fete-pay="potins">Tout en Potins</button>
      <button class="fete-pay-mode${fetePayMode === "mixte" ? " sel" : ""}" data-fete-pay="mixte">Moitié-moitié</button>
      <button class="fete-pay-mode${fetePayMode === "baies" ? " sel" : ""}" data-fete-pay="baies">Tout en Baies</button>
    </div>
    <p class="res-meta">Paiement choisi : <strong>${fetePayParts(split)}</strong> · Tes soldes : ${P.potins || 0} Potins · ${P.baies || 0} Baies</p>
    <button class="buy-btn" id="btn-fete-buy">Commander la Fête — ${fetePayParts(split)}</button>
  </div>`;
  box.querySelectorAll("[data-fete-pay]").forEach(btn => btn.addEventListener("click", () => { fetePayMode = btn.dataset.fetePay; renderShopFete(); }));
  box.querySelector("#btn-fete-buy").addEventListener("click", requestFete);
}
/* Achat de la Fête : débit immédiat du prix par habitant (50 Potins
   × résidents présents, calculé à cet instant et figé dans la
   demande), demande posée (P.feteRequest) et journalisée
   (fete_request) — le guetteur la traitera à ses passages, sans
   aucune autre intervention ; il lit le prix dans la demande et ne
   re-facture jamais. */
function requestFete() {
  if (fetePrete()) { toast("🎉 Ta Fête est déjà prête — elle t'attend sur l'accueil !"); return; }
  if (P.feteRequest) { toast("⏳ Ta Fête est déjà en préparation chez le MJ — encore un peu de patience."); return; }
  const split = fetePaySplit(fetePayMode);
  const manqueP = Math.max(0, split.potins - (P.potins || 0));
  const manqueB = Math.max(0, split.baies - (P.baies || 0));
  if (manqueP > 0 || manqueB > 0) {
    const manques = [];
    if (manqueP > 0) manques.push(`${manqueP} Potins`);
    if (manqueB > 0) manques.push(`${manqueB} Baies`);
    toast(`🪙 Il te manque ${manques.join(" et ")} pour commander la Fête du village avec ce mode de paiement. Les missions, la salle et ton japonais sont tes amis…`);
    return;
  }
  P.potins -= split.potins;
  if (split.baies > 0) P.baies = (P.baies || 0) - split.baies;
  const price = split.total;
  P.feteRequest = {
    id: "fete-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    requestedAt: new Date().toISOString(), gameDate: todayStr(), price,
    payMode: fetePayMode, paidPotins: split.potins, paidBaies: split.baies
  };
  logInput("fete_request", { id: P.feteRequest.id, requestedAt: P.feteRequest.requestedAt, gameDate: P.feteRequest.gameDate, price, payMode: fetePayMode, paidPotins: split.potins, paidBaies: split.baies });
  save(); renderBandeau(); renderShop(); renderHome();
  toast("🎉 Commande transmise à Okuba ! Le MJ prépare ta Fête du village de son côté — jamais prête le jour même. Le bouton « Démarrer la fête » apparaîtra sur l'accueil quand tout sera prêt.", 6000);
}
/* Carte d'accueil « Démarrer la fête » : visible UNIQUEMENT quand
   une Fête livrée attend son visionnage. Ni le thème ni l'invité
   ne sont jamais affichés ici (surprise jusqu'au visionnage). */
/* Petit mot de l'accueil (demande du joueur, 2026-12-04) : quand une
   Fête est en préparation chez le MJ (feteRequest, pas encore
   livrée), un court message le rappelle sur l'accueil. Aucun thème
   ni invité n'est dévoilé. */
function renderFetePrepNote() {
  const box = $("#home-fete-prep"); if (!box || !P) return;
  if (P.feteRequest && !fetePrete()) {
    box.innerHTML = `<p>🎉 Une <strong>Fête du village</strong> est en préparation — le MJ s'en occupe de son côté, tu seras prévenu quand elle sera prête.</p>`;
    box.classList.remove("hidden");
  } else { box.classList.add("hidden"); box.innerHTML = ""; }
}
function renderFeteCard() {
  const card = $("#home-fete-card");
  if (!card || !P) return;
  const f = fetePrete();
  if (!f) { card.classList.add("hidden"); card.innerHTML = ""; return; }
  card.innerHTML = `
    <span class="aa-emoji">${iconXL("sun-stone")}</span>
    <span class="aa-text"><strong>🎉 Ta Fête du village est prête !</strong><small>Tout le village t'attend — lance-la quand tu veux.</small></span>
    <button class="action-btn aa-btn" id="btn-start-fete">Démarrer la fête</button>`;
  card.classList.remove("hidden");
  card.querySelector("#btn-start-fete").addEventListener("click", () => playFete(f.id));
}
/* Photo de groupe d'une Fête livrée : lien explicite d'abord
   (entrée.photoId, ou gallery.feteId — la photo de groupe porte
   groupe: true, les « volées » le même feteId sans ce drapeau) ;
   jamais une photo tombstonée. */
function feteGalleryPhoto(entry) {
  if (!entry || !P || !Array.isArray(P.gallery)) return null;
  if (entry.photoId) { const ph = galleryPhotoById(entry.photoId); if (ph) return ph; }
  const del = galleryDeletedSet();
  const cands = P.gallery.filter(ph => ph && ph.feteId && ph.feteId === entry.id && !del.has(ph.id));
  if (!cands.length) return null;
  return cands.find(ph => ph.groupe === true) || cands[0];
}
/* MESSAGE POST-FÊTE (règle du joueur, 2026-12-03) : en tout dernier
   panneau du visionnage, la liste des paires qui se sont
   rapprochées pendant la Fête — le MJ les écrit sur l'entrée
   livrée (closerPairs : [[idA, idB], …], SENS seulement, aucun
   chiffre, jamais). Aucune paire → une ligne douce. */
function feteRelationLine(entry) {
  const pairs = Array.isArray(entry && entry.closerPairs) ? entry.closerPairs : [];
  const texts = [];
  for (const pr of pairs) {
    if (!Array.isArray(pr) || pr.length < 2) continue;
    const r1 = MJ ? residentById(pr[0]) : null, r2 = MJ ? residentById(pr[1]) : null;
    if (r1 && r2) texts.push(`Pendant la fête, ${r1.name} et ${r2.name} se sont rapprochés.`);
  }
  if (!texts.length) texts.push("La fête a fait du bien à tout le monde — aucun rapprochement particulier, juste une belle soirée partagée.");
  return { speaker: "narrateur", text: texts.join(" ") };
}
/* DIAPORAMA DES FÊTES (règle du joueur, 2026-12-04 au soir) : le
   script d'une Fête peut intercaler ses photos DANS le récit via
   des lignes spéciales { speaker: "photo", photoId } écrites par
   le MJ aux moments narratifs de son choix — photos « volées »
   entre les dialogues, photo de groupe en dernière ligne photo.
   Cette transformation est scopée à la Fête (playFete) : chaque
   ligne photo est résolue ici, à la lecture, via galleryPhotoById
   (entrée présente et non supprimée → panneau photo du lecteur ;
   absente ou supprimée par le joueur → ligne retirée en silence).
   Le script STOCKÉ n'est jamais modifié : on joue une copie.
   Renvoie aussi si la photo de groupe est déjà référencée par le
   script (auquel cas playFete ne l'ajoute pas une seconde fois en
   panneau final automatique). Contrat complet : INFRA.md, passe
   « Diaporama des Fêtes + Vedette invitée ». */
function feteScriptDiaporama(entry) {
  const sc = entry && entry.script;
  const rawLines = Array.isArray(sc) ? sc : (sc && Array.isArray(sc.lines) ? sc.lines : []);
  const groupPh = feteGalleryPhoto(entry);
  let groupPhotoInScript = false;
  const lines = [];
  for (const ln of rawLines) {
    if (ln && ln.speaker === "photo") {
      const ph = galleryPhotoById(ln.photoId);
      if (!ph) continue; // photo absente ou supprimée : ligne sautée en silence
      const pl = scenePhotoLine(ph, entry.title);
      if (!pl) continue;
      if (groupPh && ph.id === groupPh.id) groupPhotoInScript = true;
      lines.push(pl);
    } else {
      lines.push(ln);
    }
  }
  const script = Array.isArray(sc) ? lines : Object.assign({}, sc, { lines });
  return { script, groupPhotoInScript };
}
/* Lecture d'une Fête livrée (accueil, ou relecture depuis
   l'album) : même lecteur que les apartés ; le script peut porter
   un diaporama intégré (voir feteScriptDiaporama) ; panneaux
   finaux : photo de groupe liée — SAUF si le script la référence
   déjà (elle est alors le dernier panneau photo du diaporama) —
   puis message des relations, toujours en tout dernier panneau.
   Une Fête sans lignes photo se lit exactement comme avant.
   La lecture complète marque watched via le onEnd du lecteur
   (kind « fete ») et ajoute l'album de souvenirs. */
function playFete(id) {
  const entry = (P.readyFetes || []).find(f => f && f.id === id);
  if (!entry) return;
  if (readyEntryArchived(entry)) { toast("🗄 Cette fête a été archivée — seul son souvenir reste dans l'album."); return; }
  currentPlay = { kind: "fete", id };
  setAparteEventMode(false);
  /* Expressions de l'invité (2027-01-02) : npcSprites (optionnel)
     donne une image par expression, résolue ligne par ligne par
     speakerArt ; npcSprite reste l'image de repli historique —
     une entrée sans npcSprites se joue exactement comme avant. */
  const guestSprites = (entry.npcSprites && typeof entry.npcSprites === "object" && !Array.isArray(entry.npcSprites)) ? entry.npcSprites : null;
  sceneGuestSprites = guestSprites;
  const guestSrc = entry.npcSprite || (guestSprites && typeof guestSprites.defaut === "string" && guestSprites.defaut) || null;
  if (guestSrc) sceneGuestArt = { src: guestSrc, name: entry.npcName || "Invité" };
  const diapo = feteScriptDiaporama(entry);
  const finals = [];
  if (!diapo.groupPhotoInScript) { const gp = scenePhotoLine(feteGalleryPhoto(entry), entry.title); if (gp) finals.push(gp); }
  finals.push(feteRelationLine(entry));
  playScriptObject(diapo.script, entry.title, finals, "Fête du village", !!guestSrc);
}
/* ═══════════════ VISITES SURPRISE (2026-12-03) ═══════════════
   Mécanique « Visite surprise » des paliers de pesée : le guetteur
   livre une visite de PNJ dans P.readyVisites (script + cadeau).
   Carte d'accueil SANS nom de PNJ ; lecture via le lecteur VN
   (speaker fixe « invite », art = npcSprite via sceneGuestArt) ;
   panneau final cadeau : standard (booster offert + 50 Potins,
   déjà crédités par le guetteur — l'appli ne crédite RIEN) ou bon
   de fête gratuite (voucher, échangé à la Boutique). */
function visitePrete() {
  return (P.readyVisites || []).find(v => v && !v.watched) || null;
}
function renderVisiteCard() {
  const card = $("#home-visite-card");
  if (!card || !P) return;
  const v = visitePrete();
  if (!v) { card.classList.add("hidden"); card.innerHTML = ""; return; }
  card.innerHTML = `
    <span class="aa-emoji">🚪</span>
    <span class="aa-text"><strong>🚪 Un visiteur t'attend à la Maison Commune !</strong><small>Quelqu'un est venu spécialement pour te féliciter…</small></span>
    <button class="action-btn aa-btn" id="btn-start-visite">Aller le rencontrer</button>`;
  card.classList.remove("hidden");
  card.querySelector("#btn-start-visite").addEventListener("click", () => playVisite(v.id));
}
function visiteGiftLine(entry) {
  const name = entry.npcName || "Ton visiteur";
  if (entry.gift && entry.gift.kind === "voucher") {
    return { speaker: "narrateur", text: `🎟 ${name} t'a offert un BON POUR UNE FÊTE GRATUITE ! Échange-le à la Boutique quand tu veux : la fête sera organisée en son honneur, et il en sera l'invité.` };
  }
  return { speaker: "narrateur", text: `🎁 ${name} t'a offert un cadeau : 1 booster mixte du set en cours (déjà ajouté à tes boosters offerts, à la Boutique) + 50 Potins. Merci pour ta visite, ${name} !` };
}
function playVisite(id) {
  const entry = (P.readyVisites || []).find(v => v && v.id === id);
  if (!entry) return;
  if (readyEntryArchived(entry)) { toast("🗄 Cette visite a été archivée — seul son souvenir reste dans l'album."); return; }
  currentPlay = { kind: "visite", id };
  setAparteEventMode(false);
  sceneGuestArt = entry.npcSprite ? { src: entry.npcSprite, name: entry.npcName || "Invité" } : null;
  sceneGuestSprites = null; // les visites n'ont pas d'expressions d'invité : jamais la carte d'une Fête précédente
  playScriptObject(entry.script, entry.script && entry.script.title, [visiteGiftLine(entry)], "Visite surprise", true);
}
/* ── BOUTIQUE — BONS DE FÊTE GRATUITE ───────────────────────────
   Un bon s'échange contre une Fête gratuite : mêmes verrous que
   requestFete (fête prête / demande en cours), SANS consommer le
   bon si l'échange est refusé. Confirmation en deux temps sur la
   carte (mini-état cohérent avec l'appli, pas de confirm()). */
let voucherConfirmId = null;
function renderShopVouchers() {
  const box = $("#shop-vouchers"); if (!box || !P) return;
  const bons = Array.isArray(P.feteVouchers) ? P.feteVouchers : [];
  if (!bons.length) { box.innerHTML = ""; voucherConfirmId = null; return; }
  box.innerHTML = `
    <h4 class="shop-section-title">🎟 Bons pour une fête gratuite</h4>
    ${bons.map(b => {
      const visite = (P.readyVisites || []).find(v => v && v.gift && v.gift.kind === "voucher" && v.gift.voucherId === b.id);
      const nomme = !visite || visite.watched;
      const inviteTxt = nomme ? `Invité : <strong>${b.npcName || "Invité surprise"}</strong>` : "invité : surprise — rencontre d'abord ton visiteur !";
      const confirming = voucherConfirmId === b.id;
      return `<div class="aparte-card voucher-card">
      <h4>🎟 Bon pour une fête gratuite</h4>
      <p class="res-meta">Offert pour un palier de pesée franchi${typeof b.milestoneKg === "number" ? ` (${b.milestoneKg} kg)` : ""} · ${inviteTxt}</p>
      <span class="scene-badge ready">🎉 Une Fête du village complète, sans dépenser de Potins</span>
      ${confirming ? `<p class="res-meta voucher-confirm-note">Échanger ce bon maintenant ? La Fête sera organisée avec cet invité — elle ne sera jamais prête le jour même.</p>
      <div class="voucher-confirm-btns"><button class="buy-btn" data-voucher-confirm="${b.id}">Oui, échanger ce bon</button><button class="buy-btn replay" data-voucher-cancel="1">Pas encore</button></div>`
      : `<button class="buy-btn" data-voucher-exchange="${b.id}">Échanger ce bon</button>`}
    </div>`; }).join("")}`;
  box.querySelectorAll("[data-voucher-exchange]").forEach(btn => btn.addEventListener("click", () => { voucherConfirmId = btn.dataset.voucherExchange; renderShopVouchers(); }));
  box.querySelectorAll("[data-voucher-cancel]").forEach(btn => btn.addEventListener("click", () => { voucherConfirmId = null; renderShopVouchers(); }));
  box.querySelectorAll("[data-voucher-confirm]").forEach(btn => btn.addEventListener("click", () => exchangeVoucher(btn.dataset.voucherConfirm)));
}
function exchangeVoucher(voucherId) {
  const bon = (P.feteVouchers || []).find(b => b && b.id === voucherId);
  if (!bon) { voucherConfirmId = null; renderShopVouchers(); return; }
  if (fetePrete()) { toast("🎉 Ta Fête est déjà prête — elle t'attend sur l'accueil !"); return; }
  if (P.feteRequest) { toast("⏳ Une Fête est déjà en préparation chez le MJ — encore un peu de patience."); return; }
  P.feteVouchers = (P.feteVouchers || []).filter(b => b && b.id !== voucherId);
  voucherConfirmId = null;
  P.feteRequest = {
    id: "fete-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    requestedAt: new Date().toISOString(), gameDate: todayStr(), price: 0,
    voucherId: bon.id, guestNpcId: bon.npcId, guestNpcName: bon.npcName
  };
  logInput("fete_request", { id: P.feteRequest.id, requestedAt: P.feteRequest.requestedAt, gameDate: P.feteRequest.gameDate, price: 0, voucherId: bon.id, guestNpcId: bon.npcId, guestNpcName: bon.npcName });
  save(); renderBandeau(); renderShop(); renderHome();
  toast(`🎉 Bon échangé ! Le MJ organisera ta Fête du village avec ${bon.npcName || "ton invité"} en invité d'honneur — jamais prête le jour même. Le bouton « Démarrer la fête » apparaîtra sur l'accueil quand tout sera prêt.`, 6000);
}
function renderSouvenirs() {
  const evScenes = eventScenesAll();
  /* CARNET DE SANTÉ (Bilan hebdomadaire, 2026-12-05) : section
     dédiée des Archives — les bilans non regardés en tête (avec
     leur bouton de lecture), puis les bilans lus (rejeu via
     data-replay → replayAparte → playBilan). Les entrées watched
     des bilans sont EXCLUES du flux générique ci-dessous pour ne
     pas apparaître deux fois. */
  /* FILS EN COURS (apartés, 2026-12-28) : section dédiée des
     Archives — les fils durables nés des apartés (promesse, dette,
     objet confié, secret, pari, rendez-vous), écrits par le MJ
     seul dans P.filsActifs : actifs d'abord, puis les résolus
     récents avec leur résolution. Aucun bouton : un fil se vit
     dans les scènes, il ne se déclenche pas à la main. */
  const filsTous = (P.filsActifs || []).filter(f => f && f.id && typeof f.resume === "string" && f.resume);
  const filsOuverts = filsTous.filter(f => f.statut !== "resolu");
  const filsResolus = filsTous.filter(f => f.statut === "resolu");
  const bilansNew = (P.readyBilans || []).filter(b => b && !b.watched && !readyEntryArchived(b));
  const bilansWatched = (P.watched || []).filter(w => w && w.bilan);
  const watchedFlow = (P.watched || []).filter(w => !(w && w.bilan));
  $("#vpanel-souvenirs").innerHTML = `
    <div class="reg-head"><img class="okuba-deco-sm" src="assets/okuba/okuba-17.png" alt="" aria-hidden="true">${icon("heart-scale")} <strong>Archives</strong> — les apartés que tu as vécus et les scènes de conclusion des événements restent ici, à revoir quand tu veux.
      <div class="reg-head-btns"><button class="buy-btn nav-panel-btn nav-galerie" id="btn-go-galerie-souv"><img class="nav-wide-bg" src="assets/nav-wide/galerie.webp" alt="" aria-hidden="true"><span class="nav-panel-label">Galerie des missions</span></button></div>
    </div>
    ${evScenes.length ? `<h4 class="shop-section-title">${icon("sun-stone")} Scènes d'événement</h4>
    ${evScenes.map(s => `<div class="aparte-card event-scene-card">
      <span class="event-ribbon">★ Événement ★</span>
      <h4>« ${s.title} »</h4>
      <p class="res-meta">Scène de conclusion d'événement${s.at ? ` · écrite le ${new Date(s.at).toLocaleDateString("fr-FR", { timeZone: "Asia/Tokyo" })}` : ""}${s.watched ? " · déjà lue" : " · pas encore lue"}</p>
      <button class="buy-btn event-read-btn" data-event-scene="${s.id}">${icon("curtains")} ${s.watched ? "Relire la scène" : "Lire la scène"}</button>
    </div>`).join("")}` : ""}
    ${bilansNew.length || bilansWatched.length ? `<h4 class="shop-section-title">📋 Carnet de santé</h4>
    ${bilansNew.map(b => `<div class="aparte-card bilan-card">
      <span class="event-ribbon bilan-ribbon">📋 Bilan hebdomadaire</span>
      <h4>« ${b.title || "Bilan de la semaine"} »</h4>
      <p class="res-meta">${b.weekLabel || "Institut Sommeil & Vie"} · pas encore lu</p>
      <button class="buy-btn event-read-btn" data-bilan-play="${b.id}">📋 Lire mon bilan</button>
    </div>`).join("")}
    ${bilansWatched.map(w => `<div class="aparte-card bilan-card">
      <span class="event-ribbon bilan-ribbon">📋 Bilan hebdomadaire</span>
      <h4>« ${w.title} »</h4>
      <p class="res-meta">Vu le ${new Date(w.date).toLocaleDateString("fr-FR", { timeZone: "Asia/Tokyo" })}</p>
      ${bilanAnswersHTML((P.readyBilans || []).find(b => b && b.id === w.scriptId))}
      ${souvenirArchived(w) ? `<span class="souv-archived">🗄 Bilan archivé — seul le souvenir reste</span>` : `<button class="buy-btn replay" data-replay="${w.scriptId}">↻ Rejouer</button>`}
    </div>`).join("")}` : ""}
    ${filsTous.length ? `<h4 class="shop-section-title">🧵 Fils en cours</h4>
    ${filsOuverts.map(f => `<div class="aparte-card fil-card">
      <span class="event-ribbon fil-ribbon">🧵 Fil en cours</span>
      <h4>${f.resume}</h4>
      <p class="res-meta">${f.duo && f.duo.length === 2 ? duoNames(f.duo[0], f.duo[1]) + " · " : ""}${f.creeLe ? `né le ${new Date(f.creeLe).toLocaleDateString("fr-FR", { timeZone: "Asia/Tokyo" })}` : ""}</p>
    </div>`).join("")}
    ${filsResolus.map(f => `<div class="aparte-card fil-card fil-resolu">
      <span class="event-ribbon fil-ribbon fil-ribbon-resolu">🧵 Fil résolu</span>
      <h4>${f.resume}</h4>
      <p class="res-meta">${f.duo && f.duo.length === 2 ? duoNames(f.duo[0], f.duo[1]) + " · " : ""}${f.resolution ? `${f.resolution}` : "Fil arrivé à son terme."}</p>
    </div>`).join("")}` : ""}
    ${watchedFlow.length ? watchedFlow.map(w => { const duo = souvenirDuo(w); return `<div class="aparte-card">${w.fete ? `<span class="event-ribbon fete-ribbon">🎉 Fête du village</span>` : ""}${w.visite ? `<span class="event-ribbon visite-ribbon">🚪 Visite surprise</span>` : ""}${w.arrivee ? `<span class="event-ribbon arrivee-ribbon">🌱 Arrivée au village</span>` : ""}${w.scene ? `<span class="event-ribbon scene-ribbon">🎬 Scène</span>` : ""}${w.depart ? `<span class="event-ribbon depart-ribbon">🔄 Échange au village</span>` : ""}<h4>« ${w.title} »</h4><p class="res-meta">${duo ? `<span class="souv-duo">${duo.map(id => { const r = residentById(id); return r ? `<img class="souv-duo-img" src="${villageSprite(r.dex)}" alt="${r.name}">` : ""; }).join("")}<span class="souv-duo-names">${duoNames(duo[0], duo[1])}</span></span> · ` : ""}Vu le ${new Date(w.date).toLocaleDateString("fr-FR", { timeZone: "Asia/Tokyo" })}</p>${souvenirArchived(w) ? `<span class="souv-archived">🗄 Scène archivée — seul le souvenir reste</span>` : `<button class="buy-btn replay" data-replay="${w.scriptId}">↻ Rejouer</button>`}</div>`; }).join("") : ""}
    ${!watchedFlow.length && !evScenes.length && !bilansNew.length && !bilansWatched.length && !filsTous.length ? `<p class="empty-note">Rien dans tes Archives pour l'instant. Le Bazar est ouvert, juste à côté.</p>` : ""}`;
  const bgs = $("#btn-go-galerie-souv"); if (bgs) bgs.addEventListener("click", () => showScreen("galerie"));
  $$("#vpanel-souvenirs [data-replay]").forEach(b => b.addEventListener("click", () => replayAparte(b.dataset.replay)));
  $$("#vpanel-souvenirs [data-bilan-play]").forEach(b => b.addEventListener("click", () => playBilan(b.dataset.bilanPlay)));
  $$("#vpanel-souvenirs [data-event-scene]").forEach(b => b.addEventListener("click", () => playEventScene(b.dataset.eventScene)));
}
/* Duo d'un souvenir (demande du joueur, 2026-12-01 : les petites
   icônes des deux Pokémon à côté du titre) : le scriptId (préfixe
   « stock- » retiré) donne la paire du script publié ; sinon,
   l'entrée readyApartes correspondante donne firstId/secondId. */
function souvenirDuo(w) {
  const sid = String(w.scriptId || "");
  const base = sid.startsWith("stock-") ? sid.slice("stock-".length) : sid;
  const sc = MJ.scripts[base];
  if (sc && Array.isArray(sc.pair)) return sc.pair;
  const r = (P.readyApartes || []).find(x => x.id === sid);
  if (r && r.firstId && r.secondId) return [r.firstId, r.secondId];
  return null;
}
/* Relecture depuis l'album : les souvenirs pointent soit un script
   publié par le MJ (MJ.scripts), soit un aparté livré (readyApartes,
   dont l'id sert de scriptId dans P.watched). */
function replayAparte(id) {
  if (MJ.scripts[id]) playAparte(id);
  else if ((P.readyFetes || []).some(f => f && f.id === id)) playFete(id);
  else if ((P.readyVisites || []).some(v => v && v.id === id)) playVisite(id);
  else if ((P.readyArrivals || []).some(a => a && a.id === id)) playArrival(id);
  else if ((P.readyBranchChoices || []).some(b => b && b.id === id)) playBranchChoice(id);
  else if ((P.readyBilans || []).some(b => b && b.id === id)) playBilan(id);
  else if ((P.readyScenes || []).some(s => s && s.id === id)) playScene(id);
  else if ((P.readyDepartures || []).some(d => d && d.id === id)) playDeparture(id);
  else playReadyAparte(id);
}

/* ═══════════════ LECTEURS VISUAL NOVEL ═══════════════ */
/* Override d'art de scène pour le speaker fixe « invite » (visites
   surprise, et Fêtes dont l'entrée porte un npcSprite) : posé par
   playVisite / playFete, consulté par speakerArt, nettoyé quand
   une autre scène démarre sans invité (voir playScriptObject). */
let sceneGuestArt = null; // { src, name } | null
/* Expressions de l'invité de Fête (2027-01-02) : carte optionnelle
   posée par playFete depuis le champ npcSprites de l'entrée
   ({ defaut, <clé d'expression>: image, ... } — même format et
   même stockage que npcSprite) ; speakerArt y résout le champ
   `expr` de chaque ligne de l'invité. Null hors Fête à
   expressions (anciennes fêtes, visites surprise…) : la
   résolution retombe alors sur npcSprite seul, comme avant. */
let sceneGuestSprites = null; // { defaut, ... } | null
/* Données de la courbe du Bilan hebdomadaire en cours de lecture :
   posées par playBilan, consultées par le lecteur sur les lignes
   de speaker « courbe », nettoyées quand une autre scène démarre
   sans bilan (voir playScriptObject). */
let sceneChart = null; // { points: [{d, kg}], startKg } | null
/* Set de tenues d'Okuba de la scène en cours de lecture (2026-12-06) :
   posé par playScriptObject depuis le champ `okubaSet` du script
   ("classique" | "sport"), consommé par makePlayer.play (copié
   dans sa fermeture, puis remis à null — les lectures lancées
   hors playScriptObject ne sont jamais affectées). Null = aucun
   set : résolution historique des arts d'Okuba. */
let sceneOkubaSet = null; // "classique" | "sport" | null
/* Distribution FIGÉE d'une scène (2026-12-06, scène d'introduction) :
   le script peut porter `frozenCast` — { <speakerId>: {dex, name} } —
   posé par playScriptObject, consommé par makePlayer.play. Pour un
   speaker Pokémon présent dans cette table, le lecteur affiche le
   sprite de l'espèce FIGÉE au dépôt de la scène (forme d'origine),
   sans JAMAIS résoudre la fiche resident actuelle : le présentateur
   reste lui-même même si le résident a depuis ÉVOLUÉ ou QUITTÉ le
   village. Sans frozenCast (toutes les autres scènes : arrivées,
   apartés, départs…), résolution dynamique habituelle. */
let sceneFrozenCast = null; // { <speakerId>: {dex, name} } | null
/* Arts des deux rapporteurs de l'Institut Sommeil & Vie (Bilan
   hebdomadaire) : fichiers fixes assets/bilan/<speaker>-<expr>.webp ;
   une expression absente ou inconnue retombe sur « neutre ». */
const BILAN_EXPRS = { elise: ["neutre", "sourire", "serieux", "fierte"], romain: ["neutre", "sourire", "rire", "serieux", "clin-doeil"] };
function bilanArt(sp, line) {
  const ok = BILAN_EXPRS[sp] || ["neutre"];
  const e = line && ok.includes(line.expr) ? line.expr : "neutre";
  return "assets/bilan/" + sp + "-" + e + ".webp";
}
/* Courbe de poids du panneau plein écran « Depuis le tout début »
   (forme validée par le joueur, APERCU-3) : SVG tracé depuis les
   VRAIES pesées (chart.points, repris de weightLog par le
   guetteur) — polyline lavande, points dorés libellés, axes kg /
   Temps, point de départ étiqueté « <kg> kg · <date> », ligne de
   départ pointillée, et MARQUEURS DE PALIERS discrets : une ligne
   horizontale à chaque palier de visite (startKg − 1, − 2, …
   jusqu'au point le plus bas) — dérivés de chart.startKg, aucun
   champ supplémentaire. Un seul point : affiché seul, centré,
   avec son libellé. Aucun point : chaîne vide (la ligne
   « courbe » a déjà été filtrée en amont). */
function bilanChartSVG(chart) {
  const pts = ((chart && chart.points) || []).filter(p => p && typeof p.kg === "number" && isFinite(p.kg))
    .slice().sort((a, b) => String(a.d || "").localeCompare(String(b.d || "")));
  if (!pts.length) return "";
  const W = 560, H = 300, PL = 52, PR = 54, PT = 40, PB = 44;
  const vals = pts.map(p => p.kg);
  const hasStart = typeof chart.startKg === "number" && isFinite(chart.startKg);
  if (hasStart) vals.push(chart.startKg);
  /* Ligne d'arrivée de l'objectif du joueur (décision n°39,
     2026-12-06) : même traitement que la courbe « Ma progression »
     (dorée, pointillés longs, étiquette « Objectif : X kg ») —
     lue dans P.poidsCibleKg, absente si aucun objectif. */
  const cible = normPoidsCible(P && P.poidsCibleKg);
  if (cible !== null) vals.push(cible);
  let min = Math.min(...vals), max = Math.max(...vals);
  if (max - min < 2) { max += 1; min -= 1; }
  const pad = (max - min) * 0.15; max += pad; min -= pad;
  const X = i => pts.length === 1 ? PL + (W - PL - PR) / 2 : PL + (W - PL - PR) * (i / (pts.length - 1));
  const Y = kg => PT + (H - PT - PB) * (1 - (kg - min) / (max - min));
  const fmtKg = kg => (Math.round(kg * 10) / 10).toString().replace(".", ",") + " kg";
  const fmtD = d => {
    const raw = String(d || "");
    const dt = raw.includes("T") ? new Date(raw) : new Date(raw + "T12:00:00+09:00");
    return isNaN(dt) ? raw : dt.toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "Asia/Tokyo" });
  };
  let s = "";
  // Axes : ligne verticale (kg) et horizontale (Temps), discrets.
  s += `<line x1="${PL}" y1="${PT - 14}" x2="${PL}" y2="${H - PB}" stroke="#B9A8E0" stroke-width="2"/>`;
  s += `<line x1="${PL}" y1="${H - PB}" x2="${W - PR + 14}" y2="${H - PB}" stroke="#B9A8E0" stroke-width="2"/>`;
  s += `<text x="16" y="${(PT + H - PB) / 2}" font-size="13" font-weight="700" fill="#7A6BA8" transform="rotate(-90 16 ${(PT + H - PB) / 2})" text-anchor="middle">kg</text>`;
  s += `<text x="${W - PR + 10}" y="${H - 12}" font-size="13" font-weight="700" fill="#7A6BA8">Temps →</text>`;
  // Marqueurs de paliers (visites surprise) : startKg − 1, − 2, …
  // jusqu'au point le plus bas — lignes horizontales discrètes,
  // libellé du palier à droite.
  if (hasStart) {
    const lowest = Math.min(...pts.map(p => p.kg));
    for (let n = 1; ; n++) {
      const kg = Math.round((chart.startKg - n) * 10) / 10;
      if (kg < lowest - 1e-9) break;
      const y = Y(kg);
      s += `<line x1="${PL}" y1="${y}" x2="${W - PR}" y2="${y}" stroke="#C9BCE8" stroke-width="1.4" stroke-dasharray="3 5"/>`;
      s += `<text x="${W - PR + 6}" y="${y + 4}" font-size="11" font-weight="700" fill="#9A86C8">${fmtKg(kg)}</text>`;
    }
    const y = Y(chart.startKg);
    s += `<line x1="${PL}" y1="${y}" x2="${W - PR}" y2="${y}" stroke="#8A6D2F" stroke-width="1.6" stroke-dasharray="6 5"/>`;
  }
  if (cible !== null) {
    const y = Y(cible);
    s += `<line x1="${PL}" y1="${y}" x2="${W - PR}" y2="${y}" stroke="#C9A227" stroke-width="2.4" stroke-dasharray="10 6"/>`;
    s += `<text x="${PL + 6}" y="${y - 7}" font-size="12.5" font-weight="800" fill="#8A6D2F">Objectif : ${fmtKg(cible)}</text>`;
  }
  if (pts.length > 1) s += `<polyline points="${pts.map((p, i) => X(i) + "," + Y(p.kg)).join(" ")}" fill="none" stroke="#8E7CC3" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>`;
  pts.forEach((p, i) => {
    s += `<circle cx="${X(i)}" cy="${Y(p.kg)}" r="6.5" fill="#C9A227" stroke="#1E2A44" stroke-width="2.5"/>`;
    if (i === 0) {
      // Étiquette du point de départ : « <kg> kg · <date> » (APERCU-3).
      const label = fmtKg(p.kg) + " · " + fmtD(p.d);
      const lw = 22 + label.length * 7.4;
      const lx = Math.min(Math.max(X(i) - 14, PL), W - PR - lw);
      s += `<rect x="${lx}" y="${Math.max(Y(p.kg) - 42, 4)}" width="${lw}" height="26" rx="13" fill="#FFFFFF" stroke="#8E7CC3" stroke-width="1.6"/>`;
      s += `<text x="${lx + lw / 2}" y="${Math.max(Y(p.kg) - 42, 4) + 18}" text-anchor="middle" font-size="13.5" font-weight="800" fill="#4A3A75">${label}</text>`;
    } else {
      s += `<text x="${X(i)}" y="${Y(p.kg) - 13}" text-anchor="middle" font-size="13" font-weight="800" fill="#1E2A44">${fmtKg(p.kg)}</text>`;
      s += `<text x="${X(i) + (i === pts.length - 1 ? 6 : 0)}" y="${H - PB + 22}" text-anchor="${i === pts.length - 1 ? "end" : "middle"}" font-size="12" fill="#6B675A">${fmtD(p.d)}</text>`;
    }
  });
  return `<svg viewBox="0 0 ${W} ${H}" class="bilan-chart-svg" role="img" aria-label="Courbe de poids depuis le début">${s}</svg>`;
}
function makePlayer(prefix, onEnd, opts) {
  let lines = [], idx = 0, sides = {}, shown = { left: null, right: null };
  /* Mise en scène à TROIS (2026-12-02, choix du joueur) : dès qu'une
     scène compte 3 locuteurs distincts ou plus (aparté « Apparition
     d'Okuba »), le staging change — voir showTrio(). cast/trio sont
     calculés dans play() ; enteredOnce mémorise les personnages déjà
     entrés en scène (pour l'animation d'entrée) ; lastOkubaVn garde
     le dernier sprite VN d'Okuba affiché (pas de bascule vers les
     poses corps entier quand il passe en retrait) ; fitSeq invalide
     les contrôles d'encombrement des lignes précédentes. */
  let cast = [], trio = false, enteredOnce = new Set(), lastOkubaVn = null, fitSeq = 0;
  const artL = $("#" + prefix + "-art-left"), artR = $("#" + prefix + "-art-right");
  // okubaPoses : Okuba apparaît en « animé épuré » (bras croisés par
  // défaut, soupir sur les lignes marquées pose:"soupir" OU dont le
  // texte commence par un des débuts secs d'OKUBA_SOUPIR_DEBUTS).
  // Activé pour les DEUX lecteurs (ouverture ET apartés/événements)
  // depuis la purge de l'ancien rendu 3D (2026-12-01).
  const okubaPoses = !!(opts && opts.okubaPoses);
  const solo = !!(opts && opts.solo); // voir show() : locuteur seul à l'écran
  /* Set de tenues d'Okuba de la lecture en cours (2026-12-06) :
     copié depuis sceneOkubaSet par play() — voir OKUBA_SETS. */
  let curOkubaSet = null;
  /* Distribution figée de la lecture en cours (2026-12-06) :
     copiée depuis sceneFrozenCast par play() — voir plus haut. */
  let curFrozenCast = null;
  function speakerArt(sp, line) {
    if (sp === "narrateur") return null;
    if (sp === "invite") {
      if (!sceneGuestArt) return null;
      /* Expressions de l'invité de Fête (2027-01-02) : si la Fête
         a posé une carte npcSprites (sceneGuestSprites), une ligne
         de l'invité portant `expr` affiche la variante de cette
         clé ; clé inconnue ou ligne sans `expr` → l'image
         « defaut » de la carte ; sans carte (anciennes fêtes,
         visites surprise) → npcSprite via sceneGuestArt, exactement
         comme avant. */
      let src = sceneGuestArt.src;
      if (sceneGuestSprites) {
        const v = line && typeof line.expr === "string" ? sceneGuestSprites[line.expr] : null;
        if (typeof v === "string" && v) src = v;
        else if (typeof sceneGuestSprites.defaut === "string" && sceneGuestSprites.defaut) src = sceneGuestSprites.defaut;
      }
      return { src, name: sceneGuestArt.name };
    }
    if (sp === "elise") return { src: bilanArt("elise", line), name: "Élise" };
    if (sp === "romain") return { src: bilanArt("romain", line), name: "Romain" };
    if (sp === "okuba") {
      // SETS DE TENUES (2026-12-06) : si la scène (okubaSet du
      // script, copié dans curOkubaSet par play) ou la ligne
      // (okubaSet propre) désigne un set valide, l'expression de
      // la ligne (défaut « neutre ») se résout DANS ce set — et
      // jamais vers les poses historiques tant qu'un set est actif.
      const setName = (line && line.okubaSet) || curOkubaSet;
      if (setName && OKUBA_SETS[setName]) return { src: okubaSetArt(setName, (line && line.expr) || "neutre"), name: "Okuba" };
      // Sprite VN par expression : une ligne portant `expr` (scènes
      // à trois écrites par le MJ) affiche le buste correspondant ;
      // valeur absente ou inconnue → repli « neutre » via
      // okubaVnArt. Sans `expr`, les poses historiques s'appliquent.
      if (line && line.expr) return { src: okubaVnArt(line.expr), name: "Okuba" };
      if (okubaPoses) {
        const soupir = !!line && (line.pose === "soupir" || OKUBA_SOUPIR_DEBUTS.some(d => (line.text || "").startsWith(d)));
        return { src: soupir ? OKUBA_POSE_SOUPIR : OKUBA_POSE_BRAS, name: "Okuba" };
      }
      return { src: OKUBA_POSE_BRAS, name: "Okuba" };
    }
    // Distribution FIGÉE (2026-12-06, scène d'intro) : si le
    // speaker Pokémon est dans la table figée du script, son
    // sprite et son nom sont ceux du DÉPÔT de la scène — jamais
    // la fiche resident actuelle (évolution ou départ sans effet).
    const fz = curFrozenCast && curFrozenCast[sp];
    if (fz && typeof fz.dex === "number") return { src: officialArt(fz.dex), name: fz.name || sp };
    const r = residentById(sp);
    return r ? { src: officialArt(r.dex), name: r.name } : null;
  }
  /* Art d'un personnage dans le staging à trois : pour Okuba, le
     sprite VN de sa dernière réplique à expression est CONSERVÉ
     quand il passe en retrait ; une réplique sans `expr` le ramène
     aux poses et efface cette mémoire. */
  function artFor(sp, line) {
    const a = speakerArt(sp, line);
    if (sp !== "okuba") return a;
    // Une ligne à expression OU à set de tenues (2026-12-06)
    // mémorise son art VN : Okuba en retrait le conserve, comme
    // pour les lignes `expr` historiques.
    if (line && (line.expr || line.okubaSet || curOkubaSet)) { lastOkubaVn = a ? a.src : null; return a; }
    if (line) { lastOkubaVn = null; return a; }
    if (lastOkubaVn) return { src: lastOkubaVn, name: "Okuba" };
    return a;
  }
  /* Encombrement réel du cadre : si les deux cadres affichés se
     chevauchent horizontalement, il n'y a PAS la place pour le
     personnage en retrait sans rapetisser personne — il sort
     complètement du cadre (règle du joueur). Mesure sur les boîtes
     réellement rendues, revérifiée au chargement de chaque image. */
  function fitRetreat(plan) {
    const seq = fitSeq;
    const used = ["left", "right"].filter(s => plan[s]);
    if (used.length < 2) return;
    const els = { left: artL, right: artR };
    const verify = () => {
      if (seq !== fitSeq) return; // la scène a avancé entre-temps
      const a = els.left.getBoundingClientRect(), b = els.right.getBoundingClientRect();
      if (!a.width || !b.width) return; // images en cours de chargement : les écouteurs load rappelleront
      if (a.right - b.left > 4) {
        const dimSide = plan.left && plan.left.dim ? "left" : "right";
        els[dimSide].classList.add("hidden");
      }
    };
    verify();
    for (const s of used) {
      const el = els[s];
      if (!el.complete || !el.naturalWidth) el.addEventListener("load", verify, { once: true });
    }
  }
  /* STAGING À TROIS (choix validé par le joueur, 2026-12-02) :
     personne ne rapetisse, personne ne se superpose. Le locuteur
     est au premier plan, net, en pleine lumière, de son côté. Un
     personnage présent qui ne parle pas peut rester en retrait,
     assombri au bord opposé — seulement si les cadres ne se
     chevauchent pas (fitRetreat), sinon il sort du cadre. Chaque
     personnage garde son côté toute la scène. La PREMIÈRE réplique
     d'un personnage est son entrée en scène : glissement visible
     depuis son bord (classes enter-left / enter-right) — c'est le
     moment où Okuba s'incruste dans la conversation. Pendant les
     lignes du narrateur, le dernier locuteur et son retrait restent
     affichés, tous deux assombris (comme en duo). */
  function showTrio(line) {
    fitSeq++;
    const entered = [];
    for (let i = 0; i <= idx && i < lines.length; i++) {
      const s = lines[i].speaker;
      if (s && s !== "narrateur" && s !== "courbe" && s !== "donnees" && s !== "choix" && !lines[i].photoImg && !entered.includes(s)) entered.push(s);
    }
    const cur = (line.speaker && line.speaker !== "narrateur") ? line.speaker : null;
    const anchor = cur || entered[entered.length - 1] || null;
    let retreat = null;
    if (anchor) {
      for (let i = entered.length - 1; i >= 0; i--) {
        const s = entered[i];
        if (s !== anchor && sides[s] !== sides[anchor]) { retreat = s; break; }
      }
    }
    const plan = { left: null, right: null };
    if (anchor) {
      plan[sides[anchor]] = { sp: anchor, art: artFor(anchor, anchor === cur ? line : null), dim: !cur };
      if (retreat) plan[sides[retreat]] = { sp: retreat, art: artFor(retreat, null), dim: true };
    }
    for (const [el, side] of [[artL, "left"], [artR, "right"]]) {
      const p = plan[side];
      el.classList.remove("enter-left", "enter-right");
      if (!p || !p.art) { el.classList.add("hidden"); el.classList.remove("dim"); continue; }
      const key = p.sp + "|" + p.art.src;
      if (el.dataset.artkey !== key) { el.src = p.art.src; el.dataset.artkey = key; }
      el.classList.remove("hidden");
      el.classList.toggle("dim", p.dim);
      if (cur && p.sp === cur && !enteredOnce.has(cur)) {
        enteredOnce.add(cur);
        el.classList.add(side === "left" ? "enter-left" : "enter-right");
      }
    }
    fitRetreat(plan);
  }
  /* CHOIX EN PLEINE SCÈNE (apartés, 2026-12-28, décision du
     joueur) : une ligne de speaker « choix » (posée par
     playReadyAparte depuis script.choix) met la scène en pause ;
     answerChoix journalise le choix (input aparte_choix, une
     seule fois — le rejeu relit choixFait sans réémettre), pose
     choixFait sur l'entrée, insère les répliques de la branche
     choisie juste après le panneau de choix, et AJOUTE en toute
     fin de scène (après le panneau photo) le message de relation
     de la branche puis, s'il y en a un, le panneau « Nouveau
     fil ». Aucun chiffre de relation n'existe côté appli : la
     branche ne porte que le sens qualitatif (relationChange) et
     le résumé public du fil ; le delta chiffré vit chez le MJ,
     qui l'applique à la matrice sur l'input aparte_choix. */
  function answerChoix(line, opt) {
    if (!opt) return;
    if (line.branchSceneId) {
      /* CHOIX D'EMBRANCHEMENT D'ÉVOLUTION (2026-12-29) : le choix
         du joueur est journalisé (input branch_choice, une seule
         fois) et posé sur l'entrée ; le MJ prépare ensuite le kit
         d'évolution avec l'embranchement choisi. Aucune finale de
         relation ni de fil pour ces scènes : les répliques de la
         branche choisie sont insérées par le code commun ci-dessous. */
      const bEntry = (P.readyBranchChoices || []).find(r => r && r.id === line.branchSceneId);
      if (bEntry && !bEntry.choixFait) {
        bEntry.choixFait = opt.id;
        try { logInput("branch_choice", { branchSceneId: line.branchSceneId, residentId: bEntry.residentId || null, residentName: bEntry.residentName || null, jalon: bEntry.jalon || null, optionId: opt.id, evolvesToDex: opt.evolvesToDex || null, at: new Date().toISOString(), gameDate: todayStr() }); } catch (e) {}
        save();
      }
    }
    if (line.aparteId) {
      const entry = (P.readyApartes || []).find(r => r && r.id === line.aparteId);
      if (entry && !entry.choixFait) {
        entry.choixFait = opt.id;
        try { logInput("aparte_choix", { aparteId: line.aparteId, optionId: opt.id, at: new Date().toISOString(), gameDate: todayStr() }); } catch (e) {}
        save();
      }
    }
    const branch = Array.isArray(opt.lignes) ? opt.lignes.filter(l => l && typeof l === "object") : [];
    if (branch.length) lines.splice(idx + 1, 0, ...branch);
    const fins = [];
    const rel = aparteRelationLine({ firstId: line.firstId, secondId: line.secondId, relationChange: opt.relationChange });
    if (rel) fins.push(rel);
    if (opt.fil && typeof opt.fil.resume === "string" && opt.fil.resume) fins.push({ speaker: "narrateur", text: "🧵 Nouveau fil : " + opt.fil.resume, filNote: true });
    if (fins.length) lines.push(...fins);
    const choixEl = $("#" + prefix + "-choix"); if (choixEl) choixEl.classList.add("hidden");
    const boxEl = $("#" + prefix + "-box"); if (boxEl) boxEl.classList.remove("choix-mode");
    idx++; show();
  }
  function show() {
    const line = lines[idx];
    if (!line) { end(); return; }
    /* FOND DE SCÈNE PAR LIGNE (2026-12-06, scènes d'intro) : une
       ligne portant `bg` (chemin d'asset) change le fond du
       plateau (calque #<prefix>-bg) ; le fond RESTE ensuite en
       place jusqu'à la ligne suivante qui en porte un. Sans champ
       bg, le fond courant n'est pas touché (rétro-compatibilité
       totale : aucune scène antérieure n'en porte). Le chemin
       bilan est inchangé : playBilan réaffiche le calque, dont le
       fond vient du CSS. */
    const bgEl = document.getElementById(prefix + "-bg");
    if (bgEl && typeof line.bg === "string" && line.bg) {
      if (bgEl.dataset.scenebg !== line.bg) { bgEl.style.backgroundImage = `url("${line.bg}")`; bgEl.dataset.scenebg = line.bg; }
      bgEl.classList.remove("hidden");
    }
    /* PANNEAU PHOTO (lot Galerie, 2026-12-02) : une ligne portant
       photoImg est le DERNIER panneau de la scène — la photo liée
       s'affiche dans le plateau (panneau #<prefix>-photo, présent
       sur le plateau des apartés), les personnages s'effacent et
       la boîte de dialogue porte la mention exacte. Toute autre
       ligne masque le panneau. */
    const photoEl = $("#" + prefix + "-photo");
    /* PANNEAU COURBE (Bilan hebdomadaire, 2026-12-05) : une ligne
       de speaker « courbe » affiche le panneau « rapport de
       recherche » (courbe de poids en SVG, tracée depuis
       sceneChart), les personnages s'effacent et la boîte de
       dialogue porte le libellé du rapport ; l'avancement se fait
       comme une ligne normale. Toute autre ligne masque le
       panneau. Sans données (sceneChart vide), la ligne a déjà
       été filtrée à la lecture (voir play). */
    const chartEl = $("#" + prefix + "-chart");
    /* PANNEAU DONNÉES (Bilan hebdomadaire, forme validée APERCU-2) :
       une ligne de speaker « donnees » (items: [chaînes]) affiche
       ou met à jour le chip de données façon rapport Sleep, en bas
       à droite du plateau ; le chip RESTE visible pour les lignes
       suivantes jusqu'à une autre ligne « donnees » ; items vide
       → le chip se masque (les panneaux disparaissent pendant le
       volet de Romain). La ligne n'a pas de texte : c'est un
       battement — l'affichage courant (locuteur, texte, panneau)
       reste en place, seul le chip change. */
    if (line.speaker === "donnees") {
      const dataEl = $("#" + prefix + "-data");
      if (dataEl) {
        const items = Array.isArray(line.items) ? line.items.filter(x => typeof x === "string" && x) : [];
        if (items.length) {
          const box = dataEl.querySelector(".ap-data-items");
          if (box) box.textContent = items.join(" • ");
          dataEl.classList.remove("hidden");
        } else dataEl.classList.add("hidden");
      }
      return;
    }
    /* PANNEAU CHOIX (apartés, 2026-12-28) : la boîte affiche la
       question et les boutons d'options (conteneur #<prefix>-choix,
       présent sur le plateau des apartés) ; la scène ne repart que
       par answerChoix — next() est verrouillé sur cette ligne. */
    const choixEl = $("#" + prefix + "-choix");
    if (line.speaker === "choix") {
      if (photoEl) photoEl.classList.add("hidden");
      if (chartEl) chartEl.classList.add("hidden");
      const boxEl = $("#" + prefix + "-box"); if (boxEl) boxEl.classList.add("choix-mode");
      $("#" + prefix + "-name").textContent = "À toi de choisir";
      const txtEl = $("#" + prefix + "-text");
      txtEl.textContent = line.text || "Que fais-tu ?";
      txtEl.classList.remove("relation-note"); txtEl.classList.remove("fil-note");
      if (choixEl) {
        const wrap = choixEl.querySelector(".aparte-choix-choices");
        if (wrap) {
          wrap.innerHTML = "";
          for (const opt of (Array.isArray(line.options) ? line.options : [])) {
            const b = document.createElement("button");
            b.type = "button"; b.className = "aparte-choix-btn"; b.textContent = opt.label || opt.id || "Choisir";
            b.addEventListener("click", e => { e.stopPropagation(); answerChoix(line, opt); });
            wrap.appendChild(b);
          }
        }
        choixEl.classList.remove("hidden");
      }
      return;
    }
    if (choixEl) choixEl.classList.add("hidden");
    { const boxEl = $("#" + prefix + "-box"); if (boxEl) boxEl.classList.remove("choix-mode"); }
    if (line.speaker === "courbe") {
      if (photoEl) photoEl.classList.add("hidden");
      if (chartEl) {
        const body = chartEl.querySelector(".ap-chart-body");
        if (body) body.innerHTML = bilanChartSVG(sceneChart);
        chartEl.classList.remove("hidden");
      }
      artL.classList.add("hidden"); artR.classList.add("hidden");
      $("#" + prefix + "-name").textContent = "📋 Rapport de recherche";
      $("#" + prefix + "-text").textContent = line.text || "Ta courbe de poids, pesée après pesée.";
      $("#" + prefix + "-text").classList.remove("relation-note"); // le panneau courbe n'est jamais une note de relation
      return;
    }
    if (chartEl) chartEl.classList.add("hidden");
    if (line.photoImg) {
      if (photoEl) {
        const img = photoEl.querySelector("img");
        if (img && img.getAttribute("src") !== line.photoImg) img.src = line.photoImg;
        photoEl.classList.remove("hidden");
      }
      artL.classList.add("hidden"); artR.classList.add("hidden");
      $("#" + prefix + "-name").textContent = line.photoTitle || "Photo souvenir";
      $("#" + prefix + "-text").textContent = "Photo ajoutée à la galerie";
      $("#" + prefix + "-text").classList.remove("relation-note"); // le panneau photo n'est jamais une note de relation
      return;
    }
    if (photoEl) photoEl.classList.add("hidden");
    /* Note de relation (2026-12-03) : la ligne finale d'un aparté
       dont la relation du duo a bougé se rend dans un style distinct
       (classe relation-note, voir styles.css) ; toute autre ligne la retire. */
    $("#" + prefix + "-text").classList.toggle("relation-note", !!line.relationNote);
    $("#" + prefix + "-text").classList.toggle("fil-note", !!line.filNote);
    const info = speakerArt(line.speaker, line);
    $("#" + prefix + "-name").textContent = line.speaker === "narrateur" ? "· · ·" : (info ? info.name : line.speaker);
    $("#" + prefix + "-text").textContent = line.text;
    if (solo) {
      // MODE SOLO (scène d'ouverture) : seul le locuteur du moment
      // est visible, NET, de son côté ; l'autre côté est masqué et
      // les lignes du narrateur ne montrent personne. (Correctif
      // demandé par le joueur le 2026-12-01 : le maintien de
      // l'ancien locuteur en retrait créait un « personnage
      // fantôme » semi-transparent à côté du locuteur.)
      for (const [el, side] of [[artL, "left"], [artR, "right"]]) {
        if (info && sides[line.speaker] === side) {
          const key = line.speaker + "|" + info.src;
          if (el.dataset.artkey !== key) { el.src = info.src; el.dataset.artkey = key; }
          el.classList.remove("hidden");
          el.classList.remove("dim");
        } else { el.classList.add("hidden"); el.classList.remove("dim"); }
      }
      return;
    }
    if (trio) { showTrio(line); return; }
    // Le locuteur prend son côté, net ; le personnage de l'autre côté
    // reste visible en retrait — y compris pendant les lignes du
    // narrateur (les deux restent alors en retrait).
    if (info) shown[sides[line.speaker]] = line.speaker;
    for (const [el, side] of [[artL, "left"], [artR, "right"]]) {
      const sp = shown[side];
      if (!sp) { el.classList.add("hidden"); continue; }
      const a = speakerArt(sp, sp === line.speaker ? line : null);
      // la clé inclut l'image : un changement de POSE du même
      // personnage recharge l'art aussitôt (images préchargées,
      // bascule instantanée, sans flash)
      const key = sp + "|" + a.src;
      if (el.dataset.artkey !== key) { el.src = a.src; el.dataset.artkey = key; }
      el.classList.remove("hidden");
      el.classList.toggle("dim", sp !== line.speaker);
    }
  }
  function end() { $("#" + (prefix === "vn" ? "vn" : "aparte") + "-overlay").classList.add("hidden"); if (onEnd) onEnd(); setTimeout(() => flushToastQueue(), 60); } // scène terminée : les toasts mis en file pendant la lecture s'affichent maintenant
  return {
    play(newLines, pairSides) {
      // Set de tenues d'Okuba de la scène (2026-12-06) : copié
      // depuis la variable de scène posée par playScriptObject,
      // puis la variable est remise à null — une lecture lancée
      // directement (hors playScriptObject) repart sans set.
      curOkubaSet = sceneOkubaSet; sceneOkubaSet = null;
      curFrozenCast = sceneFrozenCast; sceneFrozenCast = null;
      // Fond de scène par ligne (champ bg) : toute lecture repart
      // sans image inline sur le calque de fond du plateau, et le
      // calque repart MASQUÉ — son fond CSS est le bureau de
      // l'Institut, réservé au bilan : sans ce masquage, une scène
      // sans fond propre (événement, aparté…) héritait du bureau
      // resté visible de la lecture précédente (bug signalé par le
      // joueur le 2026-12-06). Seuls une ligne bg (show) et
      // playBilan réaffichent le calque.
      const bgEl0 = document.getElementById(prefix + "-bg");
      if (bgEl0) { bgEl0.style.backgroundImage = ""; bgEl0.dataset.scenebg = ""; bgEl0.classList.add("hidden"); }
      /* FOND DÈS LE PREMIER PANNEAU (2026-12-07) : si une ligne de
         la scène porte un fond (bg), le PREMIER fond rencontré est
         posé dès l'ouverture du lecteur — sinon le panneau de titre
         ajouté en tête (ex. « Événement — … » de playEventAuto, qui
         ne porte pas de bg) s'affichait sur le plateau noir, et le
         fond de lieu n'apparaissait qu'à la ligne suivante, donnant
         l'impression d'un fond manquant. show() prend ensuite le
         relais normalement (même valeur = aucun rechargement). Les
         scènes sans aucun bg gardent le plateau noir de théâtre. */
      const firstBg = (newLines.find(l => l && typeof l.bg === "string" && l.bg) || {}).bg;
      if (bgEl0 && firstBg) { bgEl0.style.backgroundImage = `url("${firstBg}")`; bgEl0.dataset.scenebg = firstBg; bgEl0.classList.remove("hidden"); }
      // Lignes « courbe » sans données de courbe (bilan sans
      // pesée) : sautées en silence, comme les lignes photo des
      // fêtes quand la photo a disparu.
      lines = newLines.filter(l => !(l && l.speaker === "courbe" && !(sceneChart && Array.isArray(sceneChart.points) && sceneChart.points.length)));
      idx = 0; shown = { left: null, right: null };
      sides = { ...(pairSides || {}) };
      // attribution auto des côtés : premier locuteur non-narrateur à gauche, deuxième à droite
      for (const l of lines) if (l.speaker !== "narrateur" && l.speaker !== "courbe" && l.speaker !== "donnees" && l.speaker !== "choix" && !sides[l.speaker]) {
        sides[l.speaker] = Object.values(sides).includes("left") ? "right" : "left";
      }
      // Distribution de la scène : 3 locuteurs distincts ou plus
      // (hors narrateur et lignes photo) → staging à trois. Le mode
      // solo (ouverture) n'est jamais concerné.
      cast = [...new Set(lines.filter(l => l.speaker && l.speaker !== "narrateur" && l.speaker !== "courbe" && l.speaker !== "donnees" && l.speaker !== "choix" && !l.photoImg).map(l => l.speaker))];
      trio = !solo && cast.length >= 3;
      enteredOnce = new Set(); lastOkubaVn = null; fitSeq = 0;
      artL.classList.remove("enter-left", "enter-right"); artR.classList.remove("enter-left", "enter-right");
      // préchargement des sprites VN d'Okuba réellement utilisés
      // par la scène (bascule d'expression instantanée, sans flash) —
      // résolution par set de tenues quand la scène ou la ligne en
      // porte un (2026-12-06), sinon set training historique.
      if (lines.some(l => l.speaker === "okuba" && (l.expr || l.okubaSet || curOkubaSet))) {
        [...new Set(lines.filter(l => l.speaker === "okuba").map(l => {
          const s = l.okubaSet || curOkubaSet;
          return (s && OKUBA_SETS[s]) ? okubaSetArt(s, l.expr || "neutre") : okubaVnArt(l.expr || "neutre");
        }))]
          .forEach(src => { const i = new Image(); i.src = src; });
      }
      // préchargement des sprites d'Élise et Romain réellement
      // utilisés par la scène (Bilan hebdomadaire)
      if (lines.some(l => l.speaker === "elise" || l.speaker === "romain")) {
        [...new Set(lines.filter(l => l.speaker === "elise" || l.speaker === "romain").map(l => bilanArt(l.speaker, l)))]
          .forEach(src => { const i = new Image(); i.src = src; });
      }
      artL.dataset.artkey = ""; artR.dataset.artkey = "";
      artL.removeAttribute("src"); artR.removeAttribute("src");
      const photoEl0 = $("#" + prefix + "-photo"); if (photoEl0) photoEl0.classList.add("hidden"); // panneau photo refermé à chaque nouvelle lecture
      const chartEl0 = $("#" + prefix + "-chart"); if (chartEl0) chartEl0.classList.add("hidden"); // panneau courbe refermé à chaque nouvelle lecture
      const dataEl0 = $("#" + prefix + "-data"); if (dataEl0) dataEl0.classList.add("hidden"); // chip de données refermé à chaque nouvelle lecture
      const choixEl0 = $("#" + prefix + "-choix"); if (choixEl0) choixEl0.classList.add("hidden"); // panneau de choix refermé à chaque nouvelle lecture
      const boxEl0 = $("#" + prefix + "-box"); if (boxEl0) boxEl0.classList.remove("choix-mode");
      const textEl0 = $("#" + prefix + "-text"); if (textEl0) textEl0.classList.remove("relation-note"); // note de relation refermée à chaque nouvelle lecture
      $("#" + (prefix === "vn" ? "vn" : "aparte") + "-overlay").classList.remove("hidden");
      show();
    },
    next() { const cur = lines[idx]; if (cur && cur.speaker === "choix") return; idx++; show(); },
    /* SWIPE DU DIAPORAMA (2026-12-05) : navigation entre photos
       CONSÉCUTIVES seulement. atPhoto dit si le panneau courant est
       un panneau photo ; photoStep ne bouge que si la ligne
       immédiatement voisine (idx ± 1) est AUSSI un panneau photo —
       un swipe ne saute donc JAMAIS une ligne de dialogue, et
       l'avancement normal au toucher reprend exactement où le
       swipe a posé le lecteur. Hors panneau photo, ou voisin non
       photo : aucun effet (renvoie false). */
    atPhoto() { const l = lines[idx]; return !!(l && l.photoImg); },
    photoStep(dir) {
      const cur = lines[idx];
      if (!cur || !cur.photoImg) return false;
      const j = idx + (dir === "next" ? 1 : -1);
      const tgt = lines[j];
      if (!tgt || !tgt.photoImg) return false;
      idx = j; show(); return true;
    }
  };
}
const vnPlayer = makePlayer("vn", () => { if (!P.openingSeen) { P.openingSeen = true; save(); } renderHome(); }, { okubaPoses: true, solo: true });
$("#vn-box").addEventListener("click", () => vnPlayer.next());
$("#vn-skip").addEventListener("click", () => { $("#vn-overlay").classList.add("hidden"); if (!P.openingSeen) { P.openingSeen = true; save(); } renderHome(); setTimeout(() => flushToastQueue(), 60); });
/* Répliques d'Okuba jouées en pose SOUPIR (pose 6) dans la scène
   d'ouverture : ses lignes les plus sèches/résignées, repérées par
   le début exact du texte (si le MJ retouche une ligne, elle
   retombe simplement sur la pose par défaut). Les autres répliques
   d'Okuba sont en pose BRAS CROISÉS (pose 2). */
const OKUBA_SOUPIR_DEBUTS = [
  "Je suis Okuba. Je tiens la pointeuse", // « …faute de personnel, à peu près tout le reste »
  "Les Potins sont notre monnaie locale", // « Non, je ne dirai pas ce qu'on y entend »
  "…Premier jour terminé" // « Essayez de le garder. Ou pas. Je tamponnerai quand même »
];
const OPENING_SOUPIR_DEBUTS = OKUBA_SOUPIR_DEBUTS; // ancien nom, conservé par compatibilité
/* Scène d'ouverture (décision du joueur, 2026-12-06) : l'ouverture
   d'origine (MJ.opening, jouée par le lecteur VN) est SUPPRIMÉE et
   remplacée partout par la scène libre « Premier tampon »
   (readyScenes, id « intro-premier-tampon », lecteur de scènes).
   MJ.opening n'est plus lu par aucun chemin — le champ a été retiré
   de game_state. Les deux boutons historiques gardent leur câblage
   sur playOpening : #btn-opening (carte CTA d'accueil) et
   #btn-replay-opening (pied d'accueil). Dès que la scène existe,
   openingSeen est posé : la CTA et le toast de bienvenue, tous deux
   conditionnés à ce drapeau, se taisent définitivement. */
function playOpening() {
  const entry = (P.readyScenes || []).find(s => s && s.id === "intro-premier-tampon");
  if (!entry) { toast(`${icon("curtains")} La scène d'ouverture n'est pas encore disponible.`); return; }
  if (!P.openingSeen) { P.openingSeen = true; save(); }
  playScene("intro-premier-tampon");
}
$("#btn-opening").addEventListener("click", playOpening);
$("#btn-replay-opening").addEventListener("click", playOpening);
/* Bouton de pied « Revoir la présentation des onglets » (demande du
   joueur, 2026-12-06) : relance la scène libre tutoriel, distincte
   de la scène d'ouverture — même chemin que le rejeu des Archives
   (playScene), donc disponible même après lecture et épuration de
   l'accueil. */
$("#btn-replay-tutorial").addEventListener("click", () => {
  const entry = (P.readyScenes || []).find(s => s && s.id === "tutoriel-tour-des-ecrans");
  if (!entry) { toast(`${icon("curtains")} La présentation des onglets n'est pas encore disponible.`); return; }
  playScene("tutoriel-tour-des-ecrans");
});

/* Lecture en cours : { kind: "mj", scriptId } pour un script publié,
   { kind: "ready", id } pour un aparté livré (stock ou écrit par le MJ).
   La lecture COMPLÈTE (onEnd du lecteur) marque l'aparté comme vu et
   l'ajoute à l'album de souvenirs ; fermer avant la fin ne marque rien. */
let currentPlay = null;
/* Mode « événement » du plateau des apartés : bordure dorée +
   bandeau « Événement » (styles .aparte-stage.event-mode). Posé par
   playEventIntro / playEventScene, retiré à la fin ou à la fermeture
   du lecteur — les apartés ordinaires ne l'ont jamais. */
function setAparteEventMode(on) {
  const stage = document.querySelector(".aparte-stage");
  if (stage) stage.classList.toggle("event-mode", !!on);
  const banner = $("#ap-event-banner");
  if (banner) banner.classList.toggle("hidden", !on);
}
const apPlayer = makePlayer("ap", () => {
  if (currentPlay && currentPlay.kind === "mj" && !P.watched.some(w => w.scriptId === currentPlay.scriptId)) {
    P.watched.push({ scriptId: currentPlay.scriptId, title: MJ.scripts[currentPlay.scriptId].title, date: new Date().toISOString() });
    save(); toast("💭 Aparté ajouté à tes Archives.");
  }
  if (currentPlay && currentPlay.kind === "ready") {
    const entry = (P.readyApartes || []).find(r => r.id === currentPlay.id);
    if (entry && !entry.watched) {
      entry.watched = true;
      if (!P.watched.some(w => w.scriptId === entry.id)) {
        P.watched.push({ scriptId: entry.id, title: entry.title, date: new Date().toISOString() });
      }
      save(); renderHome(); renderShop(); // la carte d'accueil « Un aparté t'attend » disparaît
      toast("💭 Aparté ajouté à tes Archives.");
    }
  }
  if (currentPlay && currentPlay.kind === "fete") {
    const entry = (P.readyFetes || []).find(f => f && f.id === currentPlay.id);
    if (entry && !entry.watched) {
      entry.watched = true;
      if (!P.watched.some(w => w.scriptId === entry.id)) {
        P.watched.push({ scriptId: entry.id, title: entry.title, date: new Date().toISOString(), fete: true });
      }
      save(); renderHome(); renderShop(); // le bouton « Démarrer la fête » disparaît, la carte redevient achetable
      toast("🎉 Fête ajoutée à tes Archives.");
    }
  }
  if (currentPlay && currentPlay.kind === "visite") {
    const entry = (P.readyVisites || []).find(v => v && v.id === currentPlay.id);
    if (entry && !entry.watched) {
      entry.watched = true;
      if (!P.watched.some(w => w.scriptId === entry.id)) {
        P.watched.push({ scriptId: entry.id, title: entry.title || (entry.script && entry.script.title) || "Visite surprise", date: new Date().toISOString(), visite: true });
      }
      save(); renderHome(); renderShop();
      toast("🚪 Visite ajoutée à tes Archives.");
    }
  }
  if (currentPlay && currentPlay.kind === "departure") {
    const entry = (P.readyDepartures || []).find(d => d && d.id === currentPlay.id);
    if (entry && !entry.watched) {
      entry.watched = true;
      // Souvenir d'Archives (2026-12-06) : les départs n'en
      // posaient aucun — la carte d'accueil disparaissant après
      // lecture (épuration), la scène devient relisible depuis
      // les Archives (ruban « 🔄 Échange au village »).
      if (!P.watched.some(w => w.scriptId === entry.id)) {
        P.watched.push({ scriptId: entry.id, title: entry.title || "Un échange au village", date: new Date().toISOString(), depart: true });
      }
      save(); renderHome();
      toast("🔄 Échange ajouté à tes Archives — la scène y reste relisible.");
    }
  }
  if (currentPlay && currentPlay.kind === "scene") {
    const entry = (P.readyScenes || []).find(s => s && s.id === currentPlay.id);
    if (entry && !entry.watched) {
      entry.watched = true;
      if (!P.watched.some(w => w.scriptId === entry.id)) {
        P.watched.push({ scriptId: entry.id, title: entry.title || (entry.script && entry.script.title) || "Scène", date: new Date().toISOString(), scene: true });
      }
      save(); renderHome();
      toast("🎬 Scène ajoutée à tes Archives.");
    }
  }
  if (currentPlay && currentPlay.kind === "arrival") {
    const entry = (P.readyArrivals || []).find(a => a && a.id === currentPlay.id);
    if (entry && !entry.watched) {
      entry.watched = true;
      if (!P.watched.some(w => w.scriptId === entry.id)) {
        P.watched.push({ scriptId: entry.id, title: entry.title || (entry.script && entry.script.title) || "Arrivée au village", date: new Date().toISOString(), arrivee: true });
      }
      save(); renderHome();
      toast("🌱 Rencontre ajoutée à tes Archives.");
    }
  }
  if (currentPlay && currentPlay.kind === "branch") {
    const entry = (P.readyBranchChoices || []).find(b => b && b.id === currentPlay.id);
    if (entry && !entry.watched) {
      entry.watched = true;
      if (!P.watched.some(w => w.scriptId === entry.id)) {
        P.watched.push({ scriptId: entry.id, title: entry.title || (entry.script && entry.script.title) || "Choix d'évolution", date: new Date().toISOString(), scene: true });
      }
      save(); renderHome();
      toast(entry.choixFait ? "🌟 Choix d'évolution enregistré — il est dans tes Archives." : "🎬 Scène ajoutée à tes Archives.");
    }
  }
  if (currentPlay && currentPlay.kind === "bilan") {
    const entry = (P.readyBilans || []).find(b => b && b.id === currentPlay.id);
    if (entry && !entry.watched && currentPlay.firstView && entry.answers == null) {
      /* PREMIER visionnage, questionnaire pas encore rempli : la
         fin du script n'est PAS la fin du bilan — le questionnaire
         de Romain démarre à la toute fin de ce onEnd (voir
         pendingBilanQuestId plus bas) et c'est SA clôture
         (réponses, skip ou fermeture) qui marquera watched. */
      pendingBilanQuestId = entry.id;
    } else if (entry && !entry.watched) {
      // Rejeu partiel ou bilan déjà pourvu de réponses : marquage direct.
      markBilanWatched(entry);
    }
  }
  if (currentPlay && currentPlay.kind === "event-scene") {
    const scene = eventScenesAll().find(s => s.id === currentPlay.sceneId);
    if (scene && !scene.watched) {
      scene.watched = true; // même patron que les apartés livrés : le drapeau vit sur l'entrée écrite par le MJ
      save();
      if (!$("#screen-event").classList.contains("hidden")) renderEvent();
      toast("💭 Scène d'événement ajoutée à tes Archives.");
    }
  }
  if (currentPlay && currentPlay.kind === "return") {
    const scene = returnScenesAll().find(s => s.id === currentPlay.sceneId);
    if (scene && !scene.watched) {
      scene.watched = true; // scène de retour d'un colis lettre : lue jusqu'au bout = marquée lue
      save(); renderHome();
    }
  }
  /* Scènes d'événement INMANQUABLES (2026-12-02) : la lecture
     complète pose le drapeau « vu » (P.eventSeen) — pour les scènes
     PRIORITAIRES (event-auto-*), on libère en outre la priorité et
     on enchaîne : la scène due suivante éventuelle, puis la pop-up
     d'histoire de mission qui attendait. La relecture manuelle de
     l'introduction (event-intro) et de la résolution (event-finale)
     depuis l'écran Événement pose le même drapeau : une scène lue
     jusqu'au bout n'est jamais imposée ensuite. */
  if (currentPlay && currentPlay.kind === "event-intro" && currentPlay.eventId) {
    eventSeenAll().intro[currentPlay.eventId] = true;
    save();
  }
  if (currentPlay && (currentPlay.kind === "event-auto-intro" || currentPlay.kind === "event-auto-finale" || currentPlay.kind === "event-finale")) {
    const seen = eventSeenAll();
    if (currentPlay.kind === "event-auto-intro") seen.intro[currentPlay.eventId] = true;
    else seen.finale[currentPlay.eventId] = true;
    save();
    if (!$("#screen-event").classList.contains("hidden")) renderEvent();
    if (!$("#screen-galerie").classList.contains("hidden")) renderGalerie(); // la photo de la finale peut se révéler
    if (currentPlay.kind !== "event-finale") {
      eventAutoPlaying = false;
      $("#aparte-overlay").classList.remove("event-priority");
      setTimeout(() => { checkEventScenes(); checkMissionStoryPopups(); }, 60);
    }
  }
  setAparteEventMode(false);
  currentPlay = null;
  /* Une scène d'événement différée par CE lecteur (ou par la
     lecture qui vient de finir) part aussitôt qu'il se referme. */
  setTimeout(() => checkEventScenes(), 60);
  /* Questionnaire de fin de bilan : démarré ICI, en tout dernier —
     le lecteur s'est refermé, currentPlay est soldé, et la
     réouverture synchrone de l'overlay (startBilanQuest) précède
     le checkEventScenes différé ci-dessus, qui verra donc le
     plateau occupé et différera toute scène d'événement. */
  if (pendingBilanQuestId) { const qid = pendingBilanQuestId; pendingBilanQuestId = null; startBilanQuest(qid); }
}, { okubaPoses: true }); // apartés + événements : poses animées, comme l'ouverture (purge du rendu 3D, 2026-12-01)
function playScriptObject(sc, fallbackTitle, finalLine, header, keepGuest, keepChart, midLines) {
  if (!keepGuest) { sceneGuestArt = null; sceneGuestSprites = null; }
  if (!keepChart) sceneChart = null;
  // Set de tenues d'Okuba porté par le script (2026-12-06) :
  // consommé par apPlayer.play juste après ; un script sans
  // okubaSet (toutes les scènes antérieures) laisse null.
  sceneOkubaSet = (sc && typeof sc.okubaSet === "string" && OKUBA_SETS[sc.okubaSet]) ? sc.okubaSet : null;
  // Distribution figée portée par le script (scène d'intro) :
  // consommée par apPlayer.play juste après ; null sinon.
  sceneFrozenCast = (sc && sc.frozenCast && typeof sc.frozenCast === "object") ? sc.frozenCast : null;
  // Le fond « bureau de l'Institut » ne survit à aucune nouvelle
  // scène : masqué ici, playBilan le réaffiche si l'asset existe.
  // L'image de fond POSÉE PAR UNE LIGNE (champ bg, 2026-12-06) est
  // aussi effacée ici, sinon elle survivrait en style inline sous
  // le fond CSS du bilan.
  const apBg = document.getElementById("ap-bg");
  if (apBg) { apBg.classList.add("hidden"); apBg.style.backgroundImage = ""; apBg.dataset.scenebg = ""; }
  const sides = {}; if (Array.isArray(sc.pair)) { sides[sc.pair[0]] = "left"; sides[sc.pair[1]] = "right"; }
  // carte de titre du plateau (première « ligne ») — « Aparté » par
  // défaut ; la Fête du village passe son propre en-tête.
  const lines = [{ speaker: "narrateur", text: `${header || "Aparté"} — « ${sc.title || fallbackTitle} »` }, ...sc.lines];
  /* Lignes insérées AVANT les panneaux finaux (2026-12-28) : le
     panneau de choix des apartés (ou, au rejeu, les répliques de
     la branche déjà choisie) se place après le tronc de la scène
     mais avant le panneau photo et le message de relation. */
  if (Array.isArray(midLines)) for (const ml of midLines) if (ml) lines.push(ml);
  // Lignes finales optionnelles : une ligne seule (forme historique —
  // photo liée) ou un TABLEAU de lignes ajoutées dans l'ordre donné
  // (apartés livrés : photo PUIS message de relation, 2026-12-03).
  const finals = Array.isArray(finalLine) ? finalLine : (finalLine ? [finalLine] : []);
  for (const fl of finals) if (fl) lines.push(fl);
  apPlayer.play(lines, sides);
}
function playAparte(scriptId) {
  const sc = MJ.scripts[scriptId];
  if (!sc) return;
  currentPlay = { kind: "mj", scriptId };
  setAparteEventMode(false);
  playScriptObject(sc);
}
/* ═══════════════ GARDE « SCÈNE ARCHIVÉE » (2026-12-02) ═══════
   Le guetteur réduit les apartés regardés depuis plus de 3 jours
   en coquilles légères : l'entrée readyApartes subsiste (titre,
   duo, watched) mais SANS son script, avec purged: true. Aucun
   chemin de lecture ne doit ouvrir le lecteur sur une telle
   entrée : playReadyAparte affiche un toast clair à la place, et
   l'album des Souvenirs remplace le bouton « Rejouer » par une
   mention non cliquable (voir souvenirArchived). */
function readyEntryArchived(entry) {
  if (!entry || entry.purged === true || !entry.script) return true;
  // Un script exploitable = un tableau de lignes, ou un objet
  // { lines: [...] } (les deux formes que sceneLines sait lire).
  const lines = Array.isArray(entry.script) ? entry.script : entry.script.lines;
  return !Array.isArray(lines) || !lines.length;
}
/* Un souvenir est archivé si sa scène n'est plus jouable : ni
   script publié (MJ.scripts), ni entrée readyApartes avec script
   (entrée purgée, réduite en coquille, ou disparue). */
function souvenirArchived(w) {
  const sid = String((w && w.scriptId) || "");
  const base = sid.startsWith("stock-") ? sid.slice("stock-".length) : sid;
  if (base && MJ.scripts[base]) return false; // script publié : toujours rejouable
  const rf = (P.readyFetes || []).find(x => x && x.id === sid);
  if (rf) return readyEntryArchived(rf); // souvenir de Fête : même garde d'archivage que les apartés livrés
  const rv = (P.readyVisites || []).find(x => x && x.id === sid);
  if (rv) return readyEntryArchived(rv); // souvenir de visite : même garde d'archivage
  const ra = (P.readyArrivals || []).find(x => x && x.id === sid);
  if (ra) return readyEntryArchived(ra); // souvenir d'arrivée : même garde d'archivage
  const rbc = (P.readyBranchChoices || []).find(x => x && x.id === sid);
  if (rbc) return readyEntryArchived(rbc); // souvenir de choix d'embranchement : même garde d'archivage
  const rb = (P.readyBilans || []).find(x => x && x.id === sid);
  if (rb) return readyEntryArchived(rb); // souvenir de bilan : même garde d'archivage
  const rs = (P.readyScenes || []).find(x => x && x.id === sid);
  if (rs) return readyEntryArchived(rs); // souvenir de scène libre : même garde d'archivage
  const rd = (P.readyDepartures || []).find(x => x && x.id === sid);
  if (rd) return readyEntryArchived(rd); // souvenir d'échange/départ : même garde d'archivage
  const r = (P.readyApartes || []).find(x => x.id === sid || x.id === "stock-" + base);
  return readyEntryArchived(r);
}
function playReadyAparte(id) {
  const entry = (P.readyApartes || []).find(r => r.id === id);
  if (!entry) return;
  if (readyEntryArchived(entry)) { toast("🗄 Cette scène a été archivée — seul son souvenir reste dans l'album."); return; }
  currentPlay = { kind: "ready", id };
  setAparteEventMode(false);
  // Panneaux finaux, DANS CET ORDRE : (1) photo du duo (palier 45) si
  // une photo est liée à cet aparté (lien explicite ou repli — voir
  // aparteGalleryPhoto) ; (2) message de relation (règle du joueur,
  // 2026-12-03) si la relation du duo a bougé pendant l'aparté —
  // voir aparteRelationLine. Aucun des deux → aucun panneau ajouté.
  const photoLine = scenePhotoLine(aparteGalleryPhoto(entry), entry.title);
  /* CHOIX EN PLEINE SCÈNE (2026-12-28, décision du joueur) : si le
     script porte un choix valide (script.choix.options non vide),
     le message de relation NE vient plus de l'entrée (le MJ ne le
     pose pas sur un aparté à choix) mais de la branche choisie.
     Première lecture : une ligne « choix » est insérée avant les
     panneaux finaux ; le lecteur la résout par answerChoix.
     Rejeu (choixFait déjà posé) : la branche choisie est rejouée
     telle quelle, sans reposer la question ni réémettre l'input,
     avec son message de relation et son panneau fil en finaux. */
  const choix = (entry.script && !Array.isArray(entry.script) && entry.script.choix && Array.isArray(entry.script.choix.options) && entry.script.choix.options.length) ? entry.script.choix : null;
  if (choix) {
    const deja = choix.options.find(o => o && o.id === entry.choixFait) || null;
    if (deja) {
      const fins = [photoLine, aparteRelationLine({ firstId: entry.firstId, secondId: entry.secondId, relationChange: deja.relationChange }),
        (deja.fil && typeof deja.fil.resume === "string" && deja.fil.resume) ? { speaker: "narrateur", text: "🧵 Nouveau fil : " + deja.fil.resume, filNote: true } : null].filter(Boolean);
      playScriptObject(entry.script, entry.title, fins, undefined, undefined, undefined, Array.isArray(deja.lignes) ? deja.lignes : []);
    } else {
      const choixLine = { speaker: "choix", text: (typeof choix.texte === "string" && choix.texte) ? choix.texte : "Que fais-tu ?", aparteId: entry.id, firstId: entry.firstId, secondId: entry.secondId,
        options: choix.options.filter(o => o && o.id && o.label).map(o => ({ id: o.id, label: o.label, lignes: Array.isArray(o.lignes) ? o.lignes : [], relationChange: o.relationChange || null, fil: o.fil || null })) };
      playScriptObject(entry.script, entry.title, [photoLine].filter(Boolean), undefined, undefined, undefined, [choixLine]);
    }
    return;
  }
  const finals = [photoLine, aparteRelationLine(entry)].filter(Boolean);
  playScriptObject(entry.script, entry.title, finals);
}
$("#ap-box").addEventListener("click", () => {
  /* Questionnaire de fin de bilan en cours : la boîte ne fait plus
     avancer le lecteur (il est terminé) — seul l'écran
     d'introduction avance au toucher, comme une ligne de dialogue ;
     les questions n'avancent QUE par leurs boutons de réponse. */
  if (bilanQuest) {
    if (bilanQuest.step === -1) { bilanQuest.step = 0; renderBilanQuest(); }
    return;
  }
  apPlayer.next();
});
/* Bouton « Passer » du questionnaire : visible dès l'introduction,
   passe TOUT le questionnaire d'un coup, sans pénalité ni remarque. */
$("#ap-quest-skip").addEventListener("click", e => {
  e.stopPropagation();
  if (bilanQuest) finishBilanQuest("skip");
});
/* Swipe du diaporama des fêtes (2026-12-05) : mêmes garde-fous que
   partout (attachHorizontalSwipe), actif UNIQUEMENT quand le
   panneau courant est un panneau photo (canStart = atPhoto) — un
   geste horizontal sur un dialogue ne change donc RIEN, pas même le
   preventDefault, et l'avancement au toucher reste exactement
   l'existant. Le swipe lui-même ne franchit que des photos
   consécutives (voir photoStep dans makePlayer). */
attachHorizontalSwipe($("#ap-box"), dir => apPlayer.photoStep(dir), () => apPlayer.atPhoto());
attachHorizontalSwipe($("#ap-photo"), dir => apPlayer.photoStep(dir), () => apPlayer.atPhoto());
$("#ap-close").addEventListener("click", () => {
  /* Questionnaire de fin de bilan EN COURS : la fermeture est un
     des trois chemins de clôture du bilan — finishBilanQuest
     marque watched, pose le souvenir, affiche le toast et ferme
     le lecteur (answers reste null, voir son en-tête). */
  if (bilanQuest) { finishBilanQuest("close"); return; }
  /* Scène d'événement PRIORITAIRE en cours : pas de fermeture —
     elle se lit jusqu'au bout (le bouton est d'ailleurs masqué par
     la classe event-priority ; ceci est le filet de sécurité). */
  if (currentPlay && (currentPlay.kind === "event-auto-intro" || currentPlay.kind === "event-auto-finale")) {
    toast("★ C'est la scène d'un événement : elle se lit jusqu'au bout, une seule fois.", 2600);
    return;
  }
  $("#aparte-overlay").classList.add("hidden"); setAparteEventMode(false); currentPlay = null; sceneGuestArt = null; sceneGuestSprites = null; sceneChart = null;
  const apBgClose = document.getElementById("ap-bg"); if (apBgClose) apBgClose.classList.add("hidden"); // fond Institut refermé avec le plateau
  setTimeout(() => checkEventScenes(), 60); // une scène différée par ce lecteur peut partir
  setTimeout(() => flushToastQueue(), 60); // les toasts mis en file pendant la scène s'affichent maintenant
});

/* ═══════════════ DÉMARRAGE ═══════════════ */
/* ── Poses de l'écran de chargement (demande du joueur, 2026-12-01) ──
   À CHAQUE affichage du chargement, un tirage SANS mémoire :
   89 % l'image normale, 10 % l'une des poses RARES disponibles
   (chances égales), 1 % l'une des poses TRÈS RARES disponibles
   (chances égales). Fichiers stables dans assets/loading/
   (okuba-normal.png, okuba-rare-1..10.png, okuba-tres-rare-1..7.png ;
   conversion : work/gen-okuba-loading.py).
   EXTENSION 2026-12-02 (demande du joueur, taux globaux INCHANGÉS —
   seuls les pools grandissent, tirage toujours uniforme dedans) :
   5 nouvelles situations rejoignent les RARES (okuba-rare-6..10,
   sources work/okuba-loading-new/loading-new-06..10.png) et les
   5 « sexy workout » rejoignent les TRÈS RARES (okuba-tres-rare-3..7,
   sources loading-new-01..05.png). Aucune pose existante retirée ;
   le faux temps de chargement (2 s max) s'applique à l'identique.
   DISPONIBILITÉ : l'appli ne demande QUE les poses listées dans
   assets/loading/index.json (régénéré par le script de conversion)
   — jamais une requête vers un fichier absent, donc jamais
   d'erreur 404 ni d'écran cassé. La normale est affichée
   immédiatement (src du HTML) ; la variante tirée la remplace dès
   que l'index est lu (quelques ms, splash encore affiché), et un
   onerror éventuel remet la normale. Après le boot, les variantes
   disponibles sont préchargées en tâche de fond (cache navigateur)
   pour les lancements suivants. Test : ?pose=rare-2 / normale /
   tres-rare-1 force une pose ; okubaLoadingRoll(r) expose le
   tirage à r imposé (après getLoadingAvail()). */
const LOADING_DIR = "assets/loading/";
const LOADING_NORMAL = LOADING_DIR + "okuba-normal.png";
/* Faux temps de chargement (demande du joueur, 2026-12-01) : si le
   tirage donne une pose RARE ou TRÈS RARE, l'écran de chargement
   reste affiché au minimum 2000 ms (le temps de l'admirer) — jamais
   plus : si le chargement réel dépasse déjà 2 s, rien n'est ajouté.
   Image normale : aucun délai artificiel (minimum actuel de
   700 ms, inchangé). Lu par hideSplash(). */
let splashMinMs = 700;
let loadingAvail = null; // { rares: [src…], tresRares: [src…] } une fois l'index lu
let loadingAvailPromise = null;
function getLoadingAvail() {
  if (!loadingAvailPromise) {
    loadingAvailPromise = fetch(LOADING_DIR + "index.json").then(async res => {
      const j = res.ok ? await res.json().catch(() => null) : null;
      loadingAvail = {
        rares: (j && Array.isArray(j.rares) ? j.rares : []).map(n => LOADING_DIR + "okuba-rare-" + n + ".png"),
        tresRares: (j && Array.isArray(j.tresRares) ? j.tresRares : []).map(n => LOADING_DIR + "okuba-tres-rare-" + n + ".png")
      };
      return loadingAvail;
    }).catch(() => { loadingAvail = { rares: [], tresRares: [] }; return loadingAvail; });
  }
  return loadingAvailPromise;
}
function okubaLoadingRoll(r) {
  const A = loadingAvail || { rares: [], tresRares: [] };
  const x = (typeof r === "number") ? r : Math.random();
  if (x < 0.01 && A.tresRares.length) return A.tresRares[Math.floor(Math.random() * A.tresRares.length)];
  if (x < 0.11 && A.rares.length) return A.rares[Math.floor(Math.random() * A.rares.length)];
  return LOADING_NORMAL;
}
async function pickLoadingPose() {
  const img = $("#splash img");
  if (!img) return;
  let src = null;
  let force = null;
  try {
    force = new URLSearchParams(location.search).get("pose");
    if (force === "normale") src = LOADING_NORMAL;
    else if (/^rare-([1-9]|10)$/.test(force || "")) src = LOADING_DIR + "okuba-" + force + ".png";
    else if (/^tres-rare-[1-7]$/.test(force || "")) src = LOADING_DIR + "okuba-" + force + ".png";
  } catch (e) {}
  if (!src) { await getLoadingAvail(); src = okubaLoadingRoll(); }
  if (src === LOADING_NORMAL) {
    /* Jour de costume rare : la pose « normale » du chargement devient
       le grand format du costume du jour (les poses rares et très
       rares du tirage, elles, restent inchangées). Traité comme la
       normale : aucun faux temps de chargement ajouté. Un forçage
       ?pose= explicite garde toujours la main. */
    const c = !force ? okubaCostumeToday() : null;
    if (!c) return; // déjà affichée
    img.onerror = () => { img.onerror = null; img.src = LOADING_NORMAL; }; // repli si le fichier est illisible
    img.src = COSTUME_LOADING[c];
    return;
  }
  splashMinMs = 2000; // pose rare ou très rare : faux temps de chargement (voir ci-dessus)
  img.onerror = () => { img.onerror = null; img.src = LOADING_NORMAL; }; // repli si le fichier est illisible
  img.src = src;
}
function preloadLoadingPoses() {
  getLoadingAvail().then(A => { [...A.rares, ...A.tresRares].forEach(src => { fetch(src).catch(() => {}); }); });
}
pickLoadingPose(); // le tirage de CE lancement (le splash est déjà au DOM, app.js est en fin de body)

/* Écran de chargement : visible dès le HTML, masqué à la fin du
   boot (avec un minimum d'affichage pour qu'il se voie vraiment). */
const splashStart = performance.now();
function hideSplash() {
  const sp = $("#splash"); if (!sp) return;
  const wait = Math.max(0, splashMinMs - (performance.now() - splashStart));
  setTimeout(() => { sp.classList.add("done"); setTimeout(() => sp.remove(), 600); }, wait);
}
/* ══════════ ÉCRAN D'INSTALLATION (première ouverture — 2026-12-07, trois versions) ══════════
   Contrat : le MJ/guetteur publie l'avancement dans player_state.data.install =
   { done: bool, steps: [[bool…] × 7 rubriques], currentTask, etaText, okubaNote, subNote }.
   Tant que install existe et que done n'est pas vrai, l'appli reste sur cet écran
   (statut relu toutes les 20 s par la boucle d'adoption). Champ ABSENT = installation
   ancienne déjà complète : l'écran ne s'affiche jamais. L'appli ne modifie jamais ce champ. */
const INSTALL_SECTIONS = [
  { title: "Les fondations du village", subs: ["Base de données et schéma", "Publication et accès"] },
  { title: "Les registres du village", subs: ["Paramètres du jeu", "Jauges et seuils d'arrivée", "Catalogue de cartes", "Sets et leurs vedettes", "Relations entre habitants", "Scène d'ouverture"] },
  { title: "Ton dossier de joueur", subs: ["Soldes et crédits de départ", "Set en cours et collection", "Poids cible et mode protéines"] },
  { title: "Les habitants", subs: ["Les 4 espèces choisies", "Sprites et animations vérifiés", "Profils des 4 habitants"] },
  { title: "Les contenus du village", subs: ["Les 200 phrases d'Okuba", "Les 10 premières missions", "Les offres de la boutique"] },
  { title: "Le gardien du village", subs: ["Guetteur actif", "Rappel du soir à 23h30", "Premier passage effectué"] },
  { title: "Dernières vérifications", subs: ["Lecture et écriture testées", "Village peuplé vérifié"] }
];
let installPollTimer = null;
function installGateActive() { return !!(P && P.install && typeof P.install === "object" && !Array.isArray(P.install) && P.install.done !== true); }
function renderInstall() {
  const inst = (P && P.install) || {};
  const steps = Array.isArray(inst.steps) ? inst.steps : [];
  let total = 0, doneCount = 0, currentIdx = -1;
  const secs = INSTALL_SECTIONS.map((sec, i) => {
    const arr = Array.isArray(steps[i]) ? steps[i] : [];
    const states = sec.subs.map((_, j) => arr[j] === true);
    const d = states.filter(Boolean).length;
    total += sec.subs.length; doneCount += d;
    const state = d === sec.subs.length ? "done" : (currentIdx === -1 ? (currentIdx = i, "now") : "todo");
    return { sec, states, d, state };
  });
  const pct = total ? Math.round(doneCount / total * 100) : 0;
  $("#inst-pct").textContent = pct + "%";
  $("#inst-bar-fill").style.width = pct + "%";
  $("#inst-card").innerHTML = secs.map((s, i) => {
    const tag = s.state === "done" ? "Terminé" : s.state === "now" ? "En cours" : "À venir";
    const badge = s.state === "done" ? "✓" : s.state === "now" ? "▶" : "○";
    let h = `<div class="inst-sec ${s.state}"><div class="inst-badge">${badge}</div><div class="inst-sec-t">${s.sec.title}</div><div class="inst-cnt">${s.d}/${s.sec.subs.length}</div><div class="inst-tag ${s.state}">${tag}</div></div>`;
    if (s.state === "now") {
      h += `<div class="inst-substeps">` + s.sec.subs.map((label, j) => {
        const st = s.states[j] ? "done" : (s.states.slice(0, j).every(Boolean) ? "now" : "todo");
        const ic = st === "done" ? "✓" : st === "now" ? "▶" : "○";
        const note = st === "now" && typeof inst.subNote === "string" && inst.subNote ? `<span class="note">${bcEsc(inst.subNote)}</span>` : "";
        return `<div class="inst-sub ${st}"><span class="ic">${ic}</span>${bcEsc(label)}${note}</div>`;
      }).join("") + `</div>`;
    }
    return h;
  }).join("");
  $("#inst-task").textContent = typeof inst.currentTask === "string" && inst.currentTask ? inst.currentTask : "Préparation du village…";
  $("#inst-eta").textContent = typeof inst.etaText === "string" && inst.etaText ? inst.etaText : "bientôt";
  if (typeof inst.okubaNote === "string" && inst.okubaNote) $("#inst-okuba").textContent = inst.okubaNote;
}
function closeInstallGate(announce) {
  const ov = $("#install-overlay");
  if (installPollTimer) { clearInterval(installPollTimer); installPollTimer = null; }
  if (ov && !ov.classList.contains("hidden")) {
    ov.classList.add("hidden");
    document.body.classList.remove("inst-open");
    if (announce) toast("🎉 Le village est ouvert ! Bienvenue à Bourg Pointage.");
  }
}
function checkInstallGate() {
  const ov = $("#install-overlay");
  if (!ov) return;
  if (!installGateActive()) { closeInstallGate(ov && !ov.classList.contains("hidden")); return; }
  renderInstall();
  ov.classList.remove("hidden");
  document.body.classList.add("inst-open");
  if (!installPollTimer) {
    installPollTimer = setInterval(async () => {
      if (!installGateActive()) { closeInstallGate(true); return; }
      try { await syncPlayerFromMJ(); } catch (e) {}
      if (!installGateActive()) closeInstallGate(true); else renderInstall();
    }, 20000);
  }
}

async function boot() {
  setTimeout(() => { bootFlips = false; }, 3000); // fin de la fenêtre « absence » : les bascules suivantes versent aussitôt
  MJ = await loadMJState(); // Supabase d'abord, repli automatique sur state.json
  if (MJ) MJ.pendingReserveChoice = normPendingReserveChoice(MJ.pendingReserveChoice, MJ.residents); // RÉSERVE : normalisation aussi sur le repli state.json (la voie Supabase la fait déjà)
  if (!MJ) {
    document.body.innerHTML = `<div style="color:#FAF5E9;padding:30px;font-family:sans-serif"><h1>Bourg Pointage</h1><p>Impossible de charger l'état du village (ni Supabase, ni state.json). L'appli doit être servie en HTTP (serveur local ou GitHub Pages), pas ouverte en fichier local.</p></div>`;
    return;
  }
  loadPlayer();
  migrateColisCatalogue(); // refonte 2026-12-02 : l'état local peut encore porter d'anciens ids de colis (réserve, missions)
  save(); // persiste l'état migré avant l'adoption éventuelle (qui re-migre après adoption)
  appliquerRetraitsChantiers(); // « PAS MAINTENANT » (2026-12-06) : les chantiers retirés sortent du catalogue local avant tout rendu et avant l'adoption (le filet du choix de chantier lit le catalogue filtré)
  await syncPlayerFromMJ(); // correction MJ éventuelle (mjRevision) : avant tout rendu, et avant la pousse initiale qui sinon l'écraserait
  checkInstallGate(); // ÉCRAN D'INSTALLATION : si le MJ n'a pas posé le drapeau d'ouverture, l'appli reste sur l'écran de construction du village
  /* Traçabilité du costume du jour dans l'état partagé (le MJ suit
     les jours rares dans player_state) : simple constat, recalculé
     à chaque ouverture — la décision, elle, reste déterministe. */
  const ocToday = { date: todayStr(), costume: okubaCostumeToday() };
  if (!P.okubaCostume || P.okubaCostume.date !== ocToday.date || P.okubaCostume.costume !== ocToday.costume) { P.okubaCostume = ocToday; save(); }
  registerPushSW(); // rappel du soir : le worker push s'enregistre tôt (aucun abonnement sans l'activation du joueur)
  renderBandeau(); renderHome(); renderDayLog(); renderSyncNote(); renderSaisiesDay();
  ensureOkubaDay(); // pré-chauffe les phrases d'Okuba (tirage du jour) sans bloquer l'ouverture
  showScreen("home");
  checkEventScenes(); // scènes d'événement inmanquables : l'introduction non vue s'impose AVANT tout accès au village ou à la Pointeuse (et avant les pop-ups d'histoire)
  checkMissionStoryPopups(); // pop-ups d'histoire des missions déjà terminées (récits écrits par le MJ dès leur départ) ; celles qui basculent au ticker du boot suivront par le même chemin
  checkTrophies(); // TROPHÉES : premier passage = RÉTROACTIVITÉ (les paliers déjà atteints par la collection et les cardStats existants se débloquent et créditent ici, une seule fois)
  if (!P.openingSeen) setTimeout(() => toast(`${icon("curtains")} Bienvenue ! Commence par la scène d'ouverture : Okuba t'attend devant la pointeuse.`), 400);
  // Boucle MJ : retenter les écritures en attente et pousser l'état joueur.
  flushSbQueue(); pushPlayerState();
  checkInstallGate(); // ÉCRAN D'INSTALLATION : second contrôle en fin de boot — l'adoption de l'état MJ peut avoir eu lieu après le premier contrôle (état local frais)
  hideSplash();
  preloadLoadingPoses(); // poses de chargement en cache pour les prochains lancements (discret, erreurs silencieuses)
}
boot();

/* Rafraîchissement de l'état au retour au premier plan (2026-12-01) :
   si le MJ a écrit dans la base pendant que l'appli était en
   arrière-plan (pointage par procuration, aparté livré, jugement),
   l'adoption (mjRevision) est retentée et les affichages suivent
   aussitôt — verrous de pointage compris. Au plus une tentative
   toutes les 30 s, silencieuse en cas d'échec. */
let lastVisibilitySync = 0;
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible" || !SB_ON || !P) return;
  if (Date.now() - lastVisibilitySync < 30000) return;
  lastVisibilitySync = Date.now();
  await syncPlayerFromMJ();
  checkInstallGate(); // le drapeau d'ouverture a pu être posé pendant l'arrière-plan
  refreshOkubaCostume(); // la journée a pu basculer (et son costume avec) pendant l'arrière-plan
  renderBandeau(); renderDayLog(); renderSaisieLocks(); renderSyncNote();
  if (!$("#screen-home").classList.contains("hidden")) renderHome();
  if (!$("#screen-village").classList.contains("hidden")) renderVillagePanels();
  checkEventScenes(); // une scène d'événement a pu arriver par l'adoption pendant l'arrière-plan : elle s'impose aussitôt
  checkMissionStoryPopups(); // un récit de mission a pu arriver par l'adoption pendant l'arrière-plan
  checkTrophies(); // la collection / les maîtrises ont pu changer par l'adoption : déblocages éventuels
});
