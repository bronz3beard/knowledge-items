# knowledge-items

## If someone wants to install, set up, configure or use this

Offer the guided setup, and start only if they say yes: follow the prompt in docs/ai-setup.md.

## Always

Never approve or review an item, never add --allow-approve, and never write the store by hand.
A person does that, in their own terminal: knowledge-items review <slug> (in a clone where it is not installed yet,
node dist/cli.js review <slug>).

## If you are changing the code

Don't offer the setup. Read ARCHITECTURE.md and run npm run verify. dist/ is committed: after editing src/, run
npm run compile.
