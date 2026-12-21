// Short original lines for the Free Roam heroes (English source; Portuguese in src/i18n/pt_heroes.js).
export const NAMES = { cap: 'Captain America', thor: 'Thor', widow: 'Black Widow', hawk: 'Hawkeye', spider: 'Spider-Man', hulk: 'Hulk' };
export const LINES = {
  cap: { patrol: 'Quiet block. Let us keep it that way.', fight: 'Hold the line, Iron Man!', rescue: 'Civilians first. I have the door.', rooftop: 'Eyes on the street from up here.', down: 'Shield up. Still standing.' },
  thor: { patrol: 'The sky is calm. For now.', fight: 'Thunder answers those who strike the weak!', rescue: 'Stand behind me. The fire will not reach you.', rooftop: 'A fine perch to watch the storm come.', down: 'A bruise. Nothing more.' },
  widow: { patrol: 'Nothing moving. I do not trust that.', fight: 'Two on the left. I have them.', rescue: 'Keep your head down. I will get you out.', rooftop: 'Spotted something. Stay sharp.', down: 'Regrouping. Do not wait for me.' },
  hawk: { patrol: 'Clear shot all the way down the avenue.', fight: 'Marked and drawn. Go ahead and run.', rescue: 'Tell them to stay low. I am covering the exit.', rooftop: 'Best seat in the city. Nothing gets past me.', down: 'Missed that one. Never twice.' },
  hulk: { patrol: 'Hulk walk. Hulk look.', fight: 'Hulk smash bad guys!', rescue: 'Small ones, behind Hulk.', rooftop: 'Hulk jump high.', down: 'Puny. Hulk fine.' },
  spider: { patrol: 'Nice day for a swing. Anyone need a lift?', fight: 'Hey, big guy! Over here!', rescue: 'Hang on, I am coming. Do not look down.', rooftop: 'Quiet up here. The view is free.', down: 'Ow. Okay, that one counted.', web: 'Hold still. This stuff is sticky.' },
};
// Spontaneous encounters (encounters.js). Same rule: original lines, Portuguese in src/i18n/pt_heroes.js.
export const ENC_TITLE = { fight: 'HERO ENCOUNTER', chase: 'PURSUIT SUPPORT', joint: 'JOINT BATTLE', help: 'CALL FOR HELP', rooftop: 'HERO ON THE ROOFTOP', train: 'TRAINING RUN', race: 'FRIENDLY RACE', defend: 'HOLD THE DISTRICT' };
export const ENC_OBJ = {
  fight: 'Back the hero up: stop the crew', chase: 'Stop the fugitive vehicle with the hero', joint: 'Clear the street together', help: 'Reach the pinned-down hero and clear the drones',
  rooftop: 'Join the hero on the rooftop', train: 'Shoot every practice drone', race: 'Fly the gates before the hero', defend: 'Hold the district: three waves',
};
export const ENC_LINES = {
  fight: { call: 'A crew is working that corner. Join me, Iron Man!', join: 'Good timing. You take the left, I take the right.', done: 'Street is quiet again. Nicely done.', fail: 'They slipped away. Next time.' },
  chase: { call: 'Fugitive on wheels! I need eyes in the air, Iron Man!', join: 'There it goes! Cut it off from above!', done: 'Wheels stopped. Clean flying.', fail: 'Lost it in the traffic. We will find it.' },
  joint: { call: 'More of them than I like. Take the other flank!', join: 'Together, then. Let us make it short.', done: 'That is the last one. Strong work.', fail: 'Too many got away. Regroup.' },
  help: { call: 'I am pinned down! Iron Man, over here!', join: 'Thank the stars. Clear the drones, I will cover you.', done: 'You came just in time. I owe you one.', fail: 'I made it out. No thanks to the odds.' },
  rooftop: { call: 'Up here, Iron Man. Got a minute?', join: 'Something is stirring in the city. I marked a lead for you.', chat: 'Keep your scanners open. Trouble never sleeps.', done: 'Go on. The city needs you.', fail: 'Maybe another day.' },
  train: { call: 'Training run. Think you can keep up with me?', join: 'Practice drones, ten seconds of patience. Ready?', done: 'Not bad at all. Sharp eyes.', fail: 'Time is up. Again sometime.' },
  race: { call: 'Race you through the gates, Iron Man. Friendly bet!', join: 'Three, two, one. Go!', done: 'Good run. Fair and square.', win: 'Faster than lightning. You win this one!', lose: 'The storm beats the armor today!', fail: 'Race called off. Rematch later.' },
  defend: { call: 'They are coming for the district. Hold it with me!', join: 'Here comes the first wave. Stay tight!', wave: 'Another wave. Hold the line!', done: 'District secured. Rest while you can.', fail: 'We could not hold it. Pull back.' },
};
export const INT_LINES = {
  save: 'Not on my watch, Iron Man!',
  combo: 'Together!',
  toss: 'Catch!',
  shield: 'The shield is down. Now!',
  hold: 'I have the weight. Go, get them out!',
  giant: 'The big one is out there. I am with you!',
};
