// Fonction Vercel : actualité sécurité civile Gironde / Médoc
// 1) lit les flux Google Actualités (gratuit, sans clé)
// 2) fait trier et classer les titres par Gemini (sans recherche web), clé dans GEMINI_API_KEY
// Si Gemini ne répond pas, la page affiche quand même les titres bruts, avec leurs liens.

const MODELE = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const HEURES_MAX = 48;   // ancienneté maximale d'un article
const MAX_PAR_ZONE = 6;

// Requêtes courtes (Google Actualités renvoie peu de résultats sur les requêtes trop longues).
// Le tri thématique est ensuite fait par Gemini.
const REQUETES = {
  medoc: [
    'Médoc',
    'Lesparre OR Pauillac OR Lacanau OR Hourtin',
    '"Castelnau-de-Médoc" OR Soulac OR Carcans OR Vendays',
    '"Le Porge" OR "Sainte-Hélène" OR Salaunes OR "Saint-Laurent-Médoc"'
  ],
  gironde: [
    'Gironde pompiers',
    'Gironde inondation OR crue OR tempête OR vigilance',
    'Gironde incendie OR accident',
    'Bordeaux manifestation OR violences OR rassemblement'
  ]
};

function decoder(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'").replace(/&amp;/g, "&").trim();
}
const balise = (bloc, nom) => { const m = bloc.match(new RegExp("<" + nom + "[^>]*>([\\s\\S]*?)</" + nom + ">")); return m ? decoder(m[1]) : ""; };

async function lireFlux(requete) {
  const url = "https://news.google.com/rss/search?q=" + encodeURIComponent(requete + " when:2d") + "&hl=fr&gl=FR&ceid=FR:fr";
  const rep = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (tableau de bord personnel)" } });
  if (!rep.ok) throw new Error("Google Actualités : réponse " + rep.status);
  const xml = await rep.text();
  const limite = Date.now() - HEURES_MAX * 3600e3;
  return (xml.match(/<item>[\s\S]*?<\/item>/g) || []).map((it) => {
    const source = balise(it, "source");
    let titre = balise(it, "title");
    if (source && titre.endsWith(" - " + source)) titre = titre.slice(0, -(source.length + 3));
    const date = new Date(balise(it, "pubDate"));
    return { titre, source, url: balise(it, "link"), date };
  }).filter((a) => a.titre && a.url && !isNaN(a.date) && a.date.getTime() >= limite);
}

const dateCourte = (d) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

async function trierAvecGemini(articles, cle) {
  const liste = articles.map((a, i) => "[" + i + "] (" + a.zone + ", " + dateCourte(a.date) + ", " + a.source + ") " + a.titre).join("\n");
  const consigne = `Voici des titres d'articles de presse des dernières 48 heures, chacun avec un numéro entre crochets.
Tu prépares le briefing du matin d'un officier de sapeurs-pompiers en Gironde.
Garde uniquement les titres utiles à la sécurité civile : manifestations et rassemblements, violences urbaines,
inondations et crues, feux, tempêtes et intempéries, accidents graves, évacuations, pollutions, risques technologiques,
perturbations majeures de circulation, événements à forte affluence. Écarte les faits divers sans enjeu de secours,
la politique, le sport, l'économie, et les doublons (garde un seul titre par événement).
Pour chaque titre gardé : sa zone (medoc ou gironde, telle qu'indiquée), une catégorie parmi
Manifestation, Violences urbaines, Inondation, Feu, Intempéries, Accident, Rassemblement, Circulation, Risque technologique,
et une brève d'une phrase qui reformule le titre SANS ajouter aucune information absente du titre.
${MAX_PAR_ZONE} titres au maximum par zone.
Réponds uniquement en JSON : {"retenus":[{"ref":0,"zone":"medoc","categorie":"...","texte":"..."}]}

${liste}`;
  const rep = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODELE}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": cle },
    body: JSON.stringify({
      contents: [{ parts: [{ text: consigne }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.2 }
    })
  });
  const data = await rep.json();
  if (!rep.ok) throw new Error("Gemini : " + (data.error && data.error.message ? data.error.message : rep.status));
  const texte = ((((data.candidates || [])[0] || {}).content || {}).parts || []).map((p) => p.text || "").join("");
  return JSON.parse(texte.slice(texte.indexOf("{"), texte.lastIndexOf("}") + 1)).retenus || [];
}

module.exports = async (req, res) => {
  try {
    const lire = async (liste) => (await Promise.all(liste.map((q) => lireFlux(q).catch(() => [])))).flat();
    const [medoc, gironde] = await Promise.all([lire(REQUETES.medoc), lire(REQUETES.gironde)]);
    const vus = new Set();
    const articles = [];
    medoc.forEach((a) => { if (!vus.has(a.url)) { vus.add(a.url); articles.push({ ...a, zone: "medoc" }); } });
    gironde.forEach((a) => { if (!vus.has(a.url)) { vus.add(a.url); articles.push({ ...a, zone: "gironde" }); } });
    articles.sort((a, b) => b.date - a.date);
    const lot = articles.slice(0, 60);

    const enBreve = (a, categorie, texte) => ({
      categorie, texte, date: dateCourte(a.date), source: a.source, url: a.url
    });
    let resultat = { gironde: [], medoc: [] }, tri = "Gemini";

    const cle = process.env.GEMINI_API_KEY;
    try {
      if (!cle) throw new Error("clé GEMINI_API_KEY absente");
      if (lot.length) {
        let retenus;
        try { retenus = await trierAvecGemini(lot, cle); }
        catch (e1) {                                        // une seconde tentative après 3 s
          await new Promise((r) => setTimeout(r, 3000));
          retenus = await trierAvecGemini(lot, cle);
        }
        retenus.forEach((r) => {
          const a = lot[r.ref];
          if (!a) return;                                   // ignore toute référence inventée
          const zone = a.zone;                              // la zone vient du flux, pas du modèle
          if (resultat[zone].length < MAX_PAR_ZONE) resultat[zone].push(enBreve(a, r.categorie || "Info", r.texte || a.titre));
        });
      }
    } catch (e) {
      // Repli sans tri : titres bruts les plus récents
      tri = "titres bruts (" + e.message + ")";
      resultat = {
        medoc: lot.filter((a) => a.zone === "medoc").slice(0, MAX_PAR_ZONE).map((a) => enBreve(a, "Info", a.titre)),
        gironde: lot.filter((a) => a.zone === "gironde").slice(0, MAX_PAR_ZONE).map((a) => enBreve(a, "Info", a.titre))
      };
    }

    // Mémoire côté Vercel : 3 h si le tri a réussi, 10 min seulement en mode dégradé (nouvel essai rapide)
    res.setHeader("Cache-Control", tri === "Gemini"
      ? "s-maxage=10800, stale-while-revalidate=600"
      : "s-maxage=600");
    res.status(200).json({ genere: new Date().toISOString(), tri, lus: lot.length, ...resultat, sources: [] });
  } catch (e) {
    res.status(500).json({ erreur: e.message });
  }
};
