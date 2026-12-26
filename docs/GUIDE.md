# Se remettre à parler néerlandais avec Vlot

## Une séance, 20 à 30 minutes

1. **Choisissez un support.** Collez un lien : article, vidéo YouTube, podcast Apple ou Spotify. Ou tapez le nom d'un podcast, ou prenez une nouveauté de vos sources.
2. **Lisez ou écoutez.** Touchez un mot pour voir son sens et d'autres exemples, ou surlignez une phrase pour la traduire. Ce que vous ajoutez reste marqué dans le texte et s'affiche à droite. Pour une vidéo ou un podcast, écoutez d'abord sans le texte.
3. **Dites les mots à voix haute.** Le français s'affiche, vous répondez en néerlandais.
4. **Parlez avec Nathalie.** Commencez par « Raconter », puis « Discuter » ou « Débattre » quand vous êtes à l'aise.
5. **Redites vos phrases corrigées** avant de partir. C'est l'étape la plus utile.

Le lendemain, les mots oubliés et vos fautes reviennent dans « Révisions ».

## Vos mots et vos supports

- **Pendant l'écoute**, touchez « Garder les 10 dernières secondes » ou la touche S : la phrase est enregistrée, marquée dans le texte et traduite, sans arrêter la lecture. La durée se règle juste à côté.
- **Supports** : tout ce que vous avez ajouté, avec la source, la date et le nombre de mots gardés.
- **Mon thésaurus** : tous vos mots et phrases enregistrés, avec recherche, tri et lien vers le texte d'origine. Le « Quiz au hasard » en tire le nombre que vous voulez.
- Chaque nom indique **de** ou **het**. Chaque verbe indique s'il est régulier et, sinon, son passé et son participe. Touchez un mot pour voir ses exemples.
- Les deux boutons « A » règlent la taille du texte.

## Vos sources

Dans « Réglages », « Mes sources », collez le lien d'un site d'actualité, d'un podcast (Apple Podcasts, Spotify, flux RSS) ou d'une chaîne YouTube, ou tapez le nom d'un podcast. Les nouveautés arrivent sur la page « Aujourd'hui », rangées par source. Un épisode s'ouvre avec le son et son texte.

## Pendant la conversation

- Mettez un casque, sinon Nathalie s'entend parler.
- Prenez votre temps. Par défaut, elle attend que vous touchiez « J'ai fini de parler » ou la barre d'espace.
- Vous cherchez un mot ? Dites-le en français, elle vous le donnera. Ou utilisez « Comment dit-on… ? ».
- « Je suis bloqué » lui demande un début de phrase.
- Elle ne vous corrige pas en direct : tout arrive à la fin.

## Première installation

1. Ouvrez l'application Terminal (Cmd + Espace, tapez « Terminal »).
2. Collez cette ligne, puis appuyez sur Entrée :

```bash
curl -fsSL https://raw.githubusercontent.com/Aure617/vlot/main/install.sh | bash
```

3. Votre navigateur s'ouvre après une minute ou deux.

Vlot se trouve dans le dossier « Vlot » de votre dossier personnel. Les fois suivantes, double-cliquez sur `Start.command`. **Pour mettre à jour**, fermez Vlot et collez la même ligne : vos leçons et vos clés sont conservées.

Ensuite, dans « Réglages », choisissez l'une de ces deux voies.

**Gratuit, sur votre Mac** (puce Apple, 16 Go de mémoire)

1. Dans « Version locale », installez « Reconnaissance et voix flamande ».
2. Installez [Ollama](https://ollama.com/download), ouvrez-le, puis installez le modèle de langue proposé.

Les réponses arrivent en 3 à 5 secondes environ. La préparation d'un article prend une à deux minutes, et les corrections environ une minute.

**En ligne, avec une clé Google**

1. Ouvrez [aistudio.google.com/api-keys](https://aistudio.google.com/api-keys) avec votre compte Google. Une clé existe peut-être déjà, sinon choisissez « Create API key ».
2. Cliquez sur « Set up billing » à côté du projet et ajoutez une carte. Google demande en général un premier achat de crédits de 5 $ minimum. Ils expirent après 12 mois et ne sont pas remboursables.
3. Fixez un plafond mensuel sur [aistudio.google.com/spend](https://aistudio.google.com/spend) : « Monthly spend cap », puis « Edit spend cap ». Il peut être dépassé d'une dizaine de minutes d'utilisation. Laissez la recharge automatique désactivée.
4. Copiez la clé. Dans Vlot, collez-la dans « Réglages », « Clés API », ligne Google.
5. Sous « Voix », choisissez « Google Live ».

Une clé neuve peut mettre une minute à fonctionner. Comptez environ 6 $ par mois pour 15 minutes par jour. Ne partagez jamais cette clé.

**Le meilleur compromis** : la voix gratuite sur le Mac, plus une clé [OpenRouter](https://openrouter.ai/keys) pour les corrections. Quelques centimes par mois.

## En cas de problème

| Problème | Solution |
|---|---|
| macOS bloque `Start.command` (après un téléchargement en ZIP) | Réglages Système, « Confidentialité et sécurité », « Ouvrir quand même » |
| Le micro ne répond pas | Autorisez-le dans la barre d'adresse, et pour votre navigateur dans « Confidentialité et sécurité », « Microphone » |
| Vlot vous comprend mal | Rapprochez-vous du micro, parlez un peu plus fort, ou utilisez un casque avec micro |
| Un article ne s'importe pas | Il est sans doute payant : copiez-collez le texte |
| Une vidéo YouTube ne passe pas | Réessayez plus tard, ou ouvrez « Transcription » sous la vidéo, copiez tout et collez-le dans Vlot |
| Un podcast Spotify est introuvable | Il n'existe sans doute que sur Spotify. Cherchez-en un autre par son nom |
| Une correction vous semble fausse | C'est possible, surtout avec le modèle local. Demandez à un Flamand ! |
