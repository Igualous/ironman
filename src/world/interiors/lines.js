// Walk-in shop dialogue (English source; Portuguese in src/i18n/pt_interiors.js).
// Per shop category: hello (entering), talk, counter (no perk ready), serve
// (perk given), scared (while the player is wanted). JARVIS asides for objects.
export const LINES = {
  generic: {
    hello: ['Welcome in!', 'Hi there. Let me know if you need anything.'],
    talk: ['Busy day. Everyone wants a look at the new stuff.', 'Is that the actual suit? My kid will never believe me.', 'We close at ten. You are welcome until then.'],
    counter: ['Anything else for you?', 'Card or cash? Or... repulsor?'],
    serve: ['There you go. On the house, for saving the bridge.'],
    scared: ['Please, we do not want any trouble.', 'The police are everywhere outside. Just... stay calm.', 'I did not see anything. I promise.'],
  },
  cafe: {
    hello: ['Morning! What can I get started for you?', 'Welcome in. The espresso is fresh.'],
    talk: ['Our beans are roasted three blocks from here.', 'Regulars swear by the cold brew. I swear at the machine.', 'You would not believe how many people try to pay with their phone through the window.'],
    counter: ['One more coffee and you will be flying without the suit.', 'The pastry case gets restocked at noon.'],
    serve: ['Double espresso, extra hot. Drink up, hero.', 'Flat white, on the house. Mind the cup with those gauntlets.'],
  },
  bakery: {
    hello: ['Fresh out of the oven, come in!', 'Smell that? Cinnamon rolls, five minutes old.'],
    talk: ['We start baking at four in the morning.', 'The sourdough starter is older than I am.'],
    counter: ['The croissants go fast. Come early tomorrow.'],
    serve: ['Warm roll and a coffee. You look like you need it.'],
  },
  burger: {
    hello: ['Welcome to Big Stack! Order at the counter!', 'Hey! Grab a booth, menus are on the wall.'],
    talk: ['Triple stack with everything. That is the house record.', 'The grill has been running since 1987. Mostly the same grease.'],
    counter: ['Fries are coming right up. Next!', 'Shakes machine is working today, believe it or not.'],
    serve: ['Number four, extra cheese. Enjoy, big guy.', 'Burger and fries. Do you even... eat in that thing?'],
  },
  restaurant: {
    hello: ['Good evening, table for one?', 'Welcome. Sit anywhere you like.'],
    talk: ['The chef learned from her grandmother. Every recipe.', 'Tonight we have the special. Ask me about it. Please.'],
    counter: ['Anything from the bar while you wait?'],
    serve: ['The house special, compliments of the chef.', 'A plate of the good stuff. The chef insisted.'],
  },
  fashion: {
    hello: ['Welcome! New season just came in.', 'Hi! Fitting rooms are at the back.'],
    talk: ['Red and gold are very in this year. I wonder why.', 'We do alterations. Not on armor, though.'],
    counter: ['Would you like a bag for that?'],
  },
  sports: {
    hello: ['Welcome! Looking for anything in particular?'],
    talk: ['Those running shoes are rated for marathons. Not for flying.', 'Our climbing gear is half off this week.'],
    counter: ['Need a receipt for that?'],
  },
  tech: {
    hello: ['Welcome! All demo units are open to try.', 'Hey! New phones are on the center tables.'],
    talk: ['Honestly, Stark tech makes everything here look like a toaster.', 'The TV wall is 8K. Best picture in the city.', 'If your suit needs a charger, we are fresh out.'],
    counter: ['Extended warranty? It covers drops. Not explosions.'],
  },
  market: {
    hello: ['Hello! Baskets are by the door.', 'Welcome. Produce came in this morning.'],
    talk: ['Aisle three has everything for a barbecue.', 'We get a lot of firefighters in here. Never a superhero before.'],
    counter: ['Do you have a loyalty card? No? Of course not.'],
    serve: ['A bottle of water and a protein bar. On us.'],
  },
  convenience: {
    hello: ['Hey. Open twenty-four seven.'],
    talk: ['Night shift is quiet. Usually.', 'Lottery tickets? I have a feeling about you.'],
    counter: ['That all for you?'],
    serve: ['Energy drink, the big one. Careful, it is strong.'],
  },
  pharmacy: {
    hello: ['Good day. How can we help?'],
    talk: ['We have bandages, but I am not sure they come in titanium.', 'Take care of yourself out there.'],
    counter: ['Anything for pain? Bruises? Shrapnel?'],
    serve: ['First-aid kit and painkillers. Follow the label, please.'],
  },
  dealer: {
    hello: ['Welcome to Velocity Motors. Have a look around.'],
    talk: ['Zero to a hundred in three point one. Slower than you, I imagine.', 'Financing is available. Even for billionaires.'],
    counter: ['I can book a test drive whenever you like.'],
  },
  bank: {
    hello: ['Welcome to First Harbor. Please wait to be called.', 'Good afternoon. Next available teller, please.'],
    talk: ['The vault is downstairs. And no, you may not see it.', 'Our security team is very nervous about your visit.'],
    counter: ['How can I help with your account today?', 'Deposits and withdrawals at this window.'],
    scared: ['Please! The vault is on a time lock, there is nothing I can do!', 'I am pressing nothing. Nothing at all.'],
  },
  garage: {
    hello: ['Hey! Watch the lift, it is up.'],
    talk: ['Brake job on that one. The owner drove it through a fire hydrant.', 'If you ever want an oil change for the suit, I am curious.'],
    counter: ['Estimate is on the board. Parts are extra.'],
  },
  // JARVIS asides
  look: {
    grocery: ['Fresh produce, sir. Pepper would approve of the vegetables.', 'Breakfast cereal. Ninety percent sugar by mass.'],
    snacks: ['Snacks, energy drinks and phone chargers. The essentials of the night shift.'],
    pharmacy: ['Painkillers, bandages, cold medicine. I would recommend the medical bay instead, sir.'],
    cooler: ['Chilled drinks. I can lower the suit temperature, if that is the appeal.'],
    clothes: ['Seasonal collection. I am told red and gold remain popular.', 'Your size is out of stock, sir. Your armored size.'],
    gear: ['Climbing gear. Charming, considering you fly.'],
  },
  device: ['A demo phone. Its security would last about four seconds against me.', 'The demo laptop is running a benchmark. Adorable.'],
  car: ['A six-cylinder coupe. Respectable, if earthbound.', 'Carbon trim, leather interior. The Audi in the garage is still faster, sir.'],
  repair: ['Worn brake pads and a cracked rotor. I would replace both.', 'The suspension is shot. Someone has been jumping curbs.'],
  atm: ['Balance check complete. Sir, the number has more digits than the screen.', 'I would not withdraw cash in that suit. It frightens the machine.'],
  fitting: ['The fitting room is occupied, sir. Possibly by a mannequin.', 'I doubt the curtain would cover the armor.'],
};

// counter perks (once every 90 s per shop): fraction of max health / energy
export const PERK = {
  cafe: { en: 0.35, label: '+ENERGY · COFFEE' },
  bakery: { en: 0.25, hp: 0.1, label: '+ENERGY · FRESH BREAD' },
  burger: { hp: 0.3, label: '+HEALTH · BURGER' },
  restaurant: { hp: 0.35, label: '+HEALTH · HOUSE SPECIAL' },
  market: { hp: 0.15, en: 0.1, label: '+HEALTH · SUPPLIES' },
  convenience: { en: 0.3, label: '+ENERGY · ENERGY DRINK' },
  pharmacy: { hp: 0.45, label: '+HEALTH · FIRST AID' },
};

export const CAT_LABEL = {
  cafe: 'CAFE', bakery: 'BAKERY', burger: 'DINER', restaurant: 'RESTAURANT', fashion: 'CLOTHING', sports: 'SPORTS', tech: 'ELECTRONICS',
  market: 'MARKET', convenience: 'CONVENIENCE', pharmacy: 'PHARMACY', dealer: 'DEALERSHIP', bank: 'BANK', garage: 'AUTO REPAIR',
};
