# Changelog

## [0.6.2](https://github.com/chenhunghan/xplora-mcp-app/compare/xplora-mcp-app-v0.6.1...xplora-mcp-app-v0.6.2) (2026-12-26)


### Bug Fixes

* **muse:** leave the list of tools to the server ([#20](https://github.com/chenhunghan/xplora-mcp-app/issues/20)) ([6b3e50d](https://github.com/chenhunghan/xplora-mcp-app/commit/6b3e50dd91cc735b34d417f866891c3881074cb4))

## [0.6.1](https://github.com/chenhunghan/xplora-mcp-app/compare/xplora-mcp-app-v0.6.0...xplora-mcp-app-v0.6.1) (2026-12-25)


### Bug Fixes

* keep the saved login when Xplora's answer to a sign-in says nothing about it ([d4019ad](https://github.com/chenhunghan/xplora-mcp-app/commit/d4019ad4721a96592994be89d75dbece1c4821fe))
* keep working when the first visitor leaves while the encryption key loads ([d4019ad](https://github.com/chenhunghan/xplora-mcp-app/commit/d4019ad4721a96592994be89d75dbece1c4821fe))
* say that Xplora may not have an older day any more, instead of only showing no places ([d4019ad](https://github.com/chenhunghan/xplora-mcp-app/commit/d4019ad4721a96592994be89d75dbece1c4821fe))
* say what was done when marking messages or replacing an alarm stops halfway ([d4019ad](https://github.com/chenhunghan/xplora-mcp-app/commit/d4019ad4721a96592994be89d75dbece1c4821fe))

## [0.6.0](https://github.com/chenhunghan/xplora-mcp-app/compare/xplora-mcp-app-v0.5.0...xplora-mcp-app-v0.6.0) (2026-12-25)


### Features

* assistants may use this in routines, and are told to be proactive ([#17](https://github.com/chenhunghan/xplora-mcp-app/issues/17)) ([5965680](https://github.com/chenhunghan/xplora-mcp-app/commit/596568013ae4a77e88698bf5529185c97f6cb2d2))


### Bug Fixes

* end school mode for sure or say so, never leave out an SOS, and keep a removed login removed ([#15](https://github.com/chenhunghan/xplora-mcp-app/issues/15)) ([b030b9b](https://github.com/chenhunghan/xplora-mcp-app/commit/b030b9bbb0ba6b101bb397f137fa304166a0ac7e))
* keep a removed login removed, and answer nothing through the old one ([b030b9b](https://github.com/chenhunghan/xplora-mcp-app/commit/b030b9bbb0ba6b101bb397f137fa304166a0ac7e))
* never invite another try of a message or change that may have gone through ([b030b9b](https://github.com/chenhunghan/xplora-mcp-app/commit/b030b9bbb0ba6b101bb397f137fa304166a0ac7e))
* say how far back calls and alerts go, and never leave out an SOS that can't be tied to a child ([b030b9b](https://github.com/chenhunghan/xplora-mcp-app/commit/b030b9bbb0ba6b101bb397f137fa304166a0ac7e))
* work again right after the encryption key couldn't be loaded once ([b030b9b](https://github.com/chenhunghan/xplora-mcp-app/commit/b030b9bbb0ba6b101bb397f137fa304166a0ac7e))

## [0.5.0](https://github.com/chenhunghan/xplora-mcp-app/compare/xplora-mcp-app-v0.4.1...xplora-mcp-app-v0.5.0) (2026-12-23)


### Features

* show at once that a pressed button's answer is on its way ([#13](https://github.com/chenhunghan/xplora-mcp-app/issues/13)) ([890bb08](https://github.com/chenhunghan/xplora-mcp-app/commit/890bb083d53abb9ea9c643ad1953ae8c99af6c9b))


### Bug Fixes

* tell Muse that the token address is also for refreshing access ([890bb08](https://github.com/chenhunghan/xplora-mcp-app/commit/890bb083d53abb9ea9c643ad1953ae8c99af6c9b))

## [0.4.1](https://github.com/chenhunghan/xplora-mcp-app/compare/xplora-mcp-app-v0.4.0...xplora-mcp-app-v0.4.1) (2026-12-23)


### Miscellaneous Chores

* release 0.4.1 to list it in the MCP registry ([#11](https://github.com/chenhunghan/xplora-mcp-app/issues/11)) ([bcedd43](https://github.com/chenhunghan/xplora-mcp-app/commit/bcedd43476f8160a0ce038cf83354f014d1efbbc))

## [0.4.0](https://github.com/chenhunghan/xplora-mcp-app/compare/xplora-mcp-app-v0.3.1...xplora-mcp-app-v0.4.0) (2026-12-23)


### Features

* change the time zone without logging in again ([40eb16c](https://github.com/chenhunghan/xplora-mcp-app/commit/40eb16c85f12a968f63fd62a7c172031da03213a))
* log in to Xplora while connecting an assistant ([40eb16c](https://github.com/chenhunghan/xplora-mcp-app/commit/40eb16c85f12a968f63fd62a7c172031da03213a))
* pages that ask one thing at a time ([#8](https://github.com/chenhunghan/xplora-mcp-app/issues/8)) ([40eb16c](https://github.com/chenhunghan/xplora-mcp-app/commit/40eb16c85f12a968f63fd62a7c172031da03213a))
* run on your own computer with npx -y xplora-mcp-app ([#7](https://github.com/chenhunghan/xplora-mcp-app/issues/7)) ([3568481](https://github.com/chenhunghan/xplora-mcp-app/commit/3568481402faae35d1fc07b3e0698eadfaa451fb))


### Bug Fixes

* count every request to Xplora when several waited for the same sign-in ([3568481](https://github.com/chenhunghan/xplora-mcp-app/commit/3568481402faae35d1fc07b3e0698eadfaa451fb))
* don't wake up for something that was already taken off a watch ([3568481](https://github.com/chenhunghan/xplora-mcp-app/commit/3568481402faae35d1fc07b3e0698eadfaa451fb))
* end all of an assistant's connections when disconnecting it ([40eb16c](https://github.com/chenhunghan/xplora-mcp-app/commit/40eb16c85f12a968f63fd62a7c172031da03213a))
* keep trying to end school mode or a one-time alarm after a long time off ([3568481](https://github.com/chenhunghan/xplora-mcp-app/commit/3568481402faae35d1fc07b3e0698eadfaa451fb))
* make a double click on Log in one sign-in to Xplora ([40eb16c](https://github.com/chenhunghan/xplora-mcp-app/commit/40eb16c85f12a968f63fd62a7c172031da03213a))

## [0.3.1](https://github.com/chenhunghan/xplora-mcp-app/compare/xplora-mcp-app-v0.3.0...xplora-mcp-app-v0.3.1) (2026-12-23)


### Bug Fixes

* **updater:** keep resource IDs next to a trailing comma or comment ([#4](https://github.com/chenhunghan/xplora-mcp-app/issues/4)) ([6ee271f](https://github.com/chenhunghan/xplora-mcp-app/commit/6ee271f22449e0db752a9c24ef927d9166871b83))

## [0.3.0](https://github.com/chenhunghan/xplora-mcp-app/compare/xplora-mcp-app-v0.2.1...xplora-mcp-app-v0.3.0) (2026-12-22)


### ⚠ BREAKING CHANGES

* sending and changing are always on. The switch in Setup is gone, so apps that are already connected can send messages and change the watches' settings, also where that was off. Whether an app asks first is up to the app. Disconnect the ones you don't want to have that in Setup.

### Features

* say who called whom ([dd70d2d](https://github.com/chenhunghan/xplora-mcp-app/commit/dd70d2d66ea8eb5d59225ba7b1ced78f326b8961))
* school mode for now, alarms, safe zones, stickers, read marks, steps and a map ([dd70d2d](https://github.com/chenhunghan/xplora-mcp-app/commit/dd70d2d66ea8eb5d59225ba7b1ced78f326b8961))


### Bug Fixes

* name stickers by their emoji in a message's text ([dd70d2d](https://github.com/chenhunghan/xplora-mcp-app/commit/dd70d2d66ea8eb5d59225ba7b1ced78f326b8961))

## [0.2.1](https://github.com/chenhunghan/xplora-mcp-app/compare/xplora-mcp-app-v0.2.0...xplora-mcp-app-v0.2.1) (2026-12-22)


### Bug Fixes

* turn sending on or off with one button, and have Muse try before saying it's off ([7a8c537](https://github.com/chenhunghan/xplora-mcp-app/commit/7a8c5374eb7290279f665b498513fe997b73c85b))

## [0.2.0](https://github.com/chenhunghan/xplora-mcp-app/compare/xplora-mcp-app-v0.1.0...xplora-mcp-app-v0.2.0) (2026-12-22)


### Features

* say whether school mode is on ([ff2332d](https://github.com/chenhunghan/xplora-mcp-app/commit/ff2332d7f8b7829328590ef0b10afef6b1f2f071))
