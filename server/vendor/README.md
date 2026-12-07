# Buttplug device configuration

`buttplug/` is a git submodule of the Buttplug project, pinned to one commit:

- Source: https://github.com/buttplugio/buttplug
- Used file: `crates/buttplug_server_device_config/build-config/buttplug-device-config-v5.json` (device config spec v5)
- Commit: the one recorded for `server/vendor/buttplug` in this repository (`git submodule status`)

Only that JSON file is read by the server and copied into the server image; the rest of the monorepo is not used.

The device configuration is licensed under the BSD 3-Clause License. See `buttplug/LICENSE`.
Copyright (c) 2016-2023, Nonpolynomial Labs, LLC.

Fetch it after cloning with `git submodule update --init`, or clone with `git clone --recurse-submodules`.
To move to a newer config: `git -C server/vendor/buttplug fetch && git -C server/vendor/buttplug checkout <commit>`, then commit the submodule change.
