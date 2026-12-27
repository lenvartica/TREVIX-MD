"use strict";
// Message and command counts since the last history sample.
let messages = 0, commands = 0;
module.exports = {
  message: () => { messages++; },
  command: () => { commands++; },
  take() {
    const taken = { messages, commands };
    messages = commands = 0;
    return taken;
  },
};
