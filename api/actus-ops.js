// Fonction Vercel : actualité sécurité civile Gironde / Médoc via Gemini (recherche Google)
// Clé lue dans la variable d'environnement GEMINI_API_KEY (réglages Vercel), jamais dans la page.
// Modèle modifiable sans toucher au code : variable GEMINI_MODEL dans Vercel.

const MODELE = process.env.GEMINI_MODEL || "gemini-3.5-flash";

module.exports = async (req, res) => {
  const cle = process.env.GEMINI_API_KEY;
  if (!cle) {
    res.status(500).json({ erreur: "Clé GEMINI_API_KEY absente des réglages Vercel." });
    return;
  }

  const aujourdhui = new Date().toLocaleDateString("fr-FR", {
    timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long", year: "numeric"
  });

  const consigne = `Nous sommes le ${aujourdhui}. Tu prépares le briefing du matin d'un officier de sapeurs-pompiers.
Recherche l'actualité des dernières 24 heures et les événements annoncés pour les 48 heures à venir,
en Gironde (33) et, à part, dans le Médoc (Lesparre, Pauillac, Castelnau-de-Médoc, Lacanau, Hourtin, Soulac, etc.).
Thèmes retenus uniquement : manifestations et rassemblements, violences urbaines, inondations et crues,
feux (végétation, habitation importants), tempête et intempéries, accidents graves, événements à forte affluence,
perturbations majeures de circulation, risques technologiques.
Règles :
- N'invente rien. Ne retiens que des faits trouvés dans des sources vérifiables (presse, préfecture, collectivités).
- Une brève = 1 ou 2 phrases factuelles, avec la date de l'événement.
- 5 brèves au maximum par zone ; si rien à signaler, liste vide.
- Un fait du Médoc va dans "medoc", pas dans "gironde".
Réponds UNIQUEMENT avec ce JSON, sans texte autour :
{"gironde":[{"categorie":"...","texte":"...","date":"...","source":"nom du média ou de l'organisme"}],
 "medoc":[{"categorie":"...","texte":"...","date":"...","source":"..."}]}
Catégories possibles : Manifestation, Violences urbaines, Inondation, Feu, Intempéries, Accident, Rassemblement, Circulation, Risque technologique.`;

  try {
    const rep = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODELE}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": cle },
        body: JSON.stringify({
          contents: [{ parts: [{ text: consigne }] }],
          tools: [{ google_search: {} }]
        })
      }
    );
    const data = await rep.json();
    if (!rep.ok) {
      res.status(502).json({ erreur: "Gemini : " + (data.error && data.error.message ? data.error.message : rep.status) });
      return;
    }

    const candidat = (data.candidates || [])[0] || {};
    const texte = ((candidat.content || {}).parts || []).map((p) => p.text || "").join("");
    const debut = texte.indexOf("{"), fin = texte.lastIndexOf("}");
    if (debut < 0 || fin < 0) throw new Error("réponse de Gemini illisible");
    const json = JSON.parse(texte.slice(debut, fin + 1));

    // Sources réellement consultées par la recherche Google (liens fournis par Gemini)
    const morceaux = ((candidat.groundingMetadata || {}).groundingChunks) || [];
    const sources = morceaux
      .filter((m) => m.web && m.web.uri)
      .map((m) => ({ titre: m.web.title || "Source", url: m.web.uri }));

    // Garde la réponse en mémoire 3 h côté Vercel : limite les appels à Gemini
    res.setHeader("Cache-Control", "s-maxage=10800, stale-while-revalidate=600");
    res.status(200).json({
      genere: new Date().toISOString(),
      gironde: Array.isArray(json.gironde) ? json.gironde : [],
      medoc: Array.isArray(json.medoc) ? json.medoc : [],
      sources
    });
  } catch (e) {
    res.status(500).json({ erreur: "Traitement impossible : " + e.message });
  }
};
