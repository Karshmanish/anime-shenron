/* ==================================================
   ANIME-SHENRON START HERE: THE PATH
   ==================================================
   The list of anime a newcomer is walked through, in order. This file is
   the only place that says WHICH anime and in WHAT order. journey.js turns
   it into the page, and the user's library (library.js) marks the steps
   they have finished.

   To change the path, edit this file:
     - id     the anime's AniList number (the number in its AniList web
              address, anilist.co/anime/1535/Death-Note). Every id below
              was checked against search-index.json.
     - title  the name shown if AniList cannot be reached
     - why    one or two sentences on why it is at this point of the path
     - note   (optional) a short practical tip, like "start with Season 1"
   Steps are done in the order written: stage 1, stage 2, the track the
   user picked in stage 3, then stage 4. Add, remove or reorder steps
   freely; nothing else needs to change.

   A good path for someone who has never watched anime:
     - starts with short, finished, widely loved stories that need no
       background knowledge
     - gets a little bolder step by step
     - lets the person choose a direction once they know what they enjoy
     - ends with the quieter, stranger "deep cuts" that anime fans love
*/

window.AnimeJourney = {
    stages: [
        {
            id: "gateway",
            title: "Gateway",
            text: "Easy to start and hard to put down. No background knowledge needed.",
            steps: [
                {
                    id: 1535,
                    title: "Death Note",
                    why: "A battle of wits between a genius student and a detective. Gripping from the first episode."
                },
                {
                    id: 5114,
                    title: "Fullmetal Alchemist: Brotherhood",
                    why: "Adventure, humor and heart in one complete story. The most often recommended all-rounder.",
                    note: "Watch Brotherhood, not the older 2003 series."
                },
                {
                    id: 21519,
                    title: "Your Name.",
                    why: "A film, so it takes one evening. Beautiful, emotional, and easy to enjoy even if you never watch another anime."
                },
                {
                    id: 1,
                    title: "Cowboy Bebop",
                    why: "Stylish, episodic and complete in a short run. It shows how cool a grown-up anime can feel."
                }
            ]
        },
        {
            id: "level-up",
            title: "Level up",
            text: "Stories people never forget. A little bigger, a little bolder.",
            steps: [
                {
                    id: 9253,
                    title: "Steins;Gate",
                    why: "A time-travel thriller that starts slowly and then does not let go.",
                    note: "Give it the first five episodes. It is worth it."
                },
                {
                    id: 16498,
                    title: "Attack on Titan",
                    why: "Intense, dark and full of twists. Season 1 tells you quickly whether it is for you.",
                    note: "Start with Season 1; the later seasons are there when you are hooked."
                },
                {
                    id: 11061,
                    title: "Hunter x Hunter (2011)",
                    why: "A long adventure that never drags, with some of the best-built story arcs in anime.",
                    note: "Watch the 2011 version, not the 1999 one."
                }
            ]
        },
        {
            id: "tracks",
            title: "Pick your direction",
            text: "By now you know a little of what you enjoy. Choose a direction; you can switch any time.",
            tracks: [
                {
                    id: "action",
                    label: "Action & adventure",
                    steps: [
                        { id: 113415, title: "Jujutsu Kaisen", why: "Modern-day sorcery with fights that look fantastic." },
                        { id: 101922, title: "Demon Slayer: Kimetsu no Yaiba", why: "A simple, emotional story with some of the most beautiful animation around." },
                        { id: 21087, title: "One-Punch Man", why: "An action parody that works as both a joke and a real fight show." },
                        { id: 101348, title: "Vinland Saga", why: "Starts as a Viking war story and grows into something deeper and quieter." }
                    ]
                },
                {
                    id: "emotional",
                    label: "Emotional",
                    steps: [
                        { id: 20665, title: "Your Lie in April", why: "Music, first love and loss. Keep tissues close." },
                        { id: 20954, title: "A Silent Voice", why: "A film about guilt, forgiveness and learning to listen." },
                        { id: 21827, title: "Violet Evergarden", why: "A former soldier learns about feelings by writing letters for other people." },
                        { id: 9989, title: "Anohana: The Flower We Saw That Day", why: "Childhood friends meet again after one of them is gone." }
                    ]
                },
                {
                    id: "mind-bending",
                    label: "Mind-bending & dark",
                    steps: [
                        { id: 19, title: "Monster", why: "A slow, tense thriller about a doctor hunting the man he once saved. One of the best-written anime." },
                        { id: 1575, title: "Code Geass: Lelouch of the Rebellion", why: "A brilliant, over-the-top game of strategy and betrayal." },
                        { id: 30, title: "Neon Genesis Evangelion", why: "A giant-robot show that is really about people. Famous for a reason, and great to talk about afterwards." },
                        { id: 97986, title: "Made in Abyss", why: "Looks gentle and cute, then goes somewhere very dark. You have been warned." }
                    ]
                },
                {
                    id: "comedy",
                    label: "Comedy & chill",
                    steps: [
                        { id: 21202, title: "KonoSuba", why: "A fantasy adventure where everything goes wrong, very funnily." },
                        { id: 101921, title: "Kaguya-sama: Love is War", why: "Two geniuses who refuse to confess first, treated like a war." },
                        { id: 140960, title: "SPY x FAMILY", why: "A spy, an assassin and a telepathic child pretend to be a family." },
                        { id: 10165, title: "Nichijou - My Ordinary Life", why: "Absurd everyday life, animated with huge care." }
                    ]
                }
            ]
        },
        {
            id: "deep-cuts",
            title: "Deep cuts",
            text: "Quieter, stranger and loved by people who have watched a lot. Take your time with these.",
            steps: [
                {
                    id: 457,
                    title: "Mushishi",
                    why: "Calm and episodic: one gentle, strange story per episode. Perfect for winding down."
                },
                {
                    id: 387,
                    title: "Haibane Renmei",
                    why: "A quiet, mysterious story about a girl who wakes up with wings in a walled town. Short and moving."
                },
                {
                    id: 339,
                    title: "Serial Experiments Lain",
                    why: "Strange, eerie and about the internet before the internet was everywhere.",
                    note: "Best watched slowly, without distractions."
                },
                {
                    id: 13125,
                    title: "From the New World",
                    why: "A thoughtful sci-fi mystery set in a disturbing, unforgettable world."
                }
            ]
        }
    ]
};
