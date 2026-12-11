// Block 25: IW4MAdmin 2026.11.23.2 default settings document, taken from the native spike run
// (test/fixtures/iw4m/settings-after-run.json) without `Id` and `MasterUrl`: IW4MAdmin creates its own
// `Id`, and CONTROL never writes `MasterUrl` (heartbeat stays on). A minimal file fails IW4MAdmin's
// configuration validation (docs/IW4MADMIN-SPIKE.md, open point 1), so CONTROL starts from this document.
export const IW4M_DEFAULT_SETTINGS = {
  "CommunityInformation": {
    "Name": "Add your community info in IW4MAdminSettings.json",
    "Tagline": "The complete administration tool Call of Duty® dedicated servers",
    "Description": "IW4MAdmin is an administration tool for IW4x, Pluto T6, Pluto IW5, CoD4x, TeknoMW3, and most Call of Duty® dedicated servers. It allows complete control of your server; from changing maps, to banning players, IW4MAdmin monitors and records activity on your server(s). With plugin support, extending its functionality is a breeze.",
    "SocialAccounts": [
      {
        "Title": "IW4MAdmin Website",
        "Url": "https://raidmax.org/IW4MAdmin",
        "IconUrl": null,
        "IconId": "ph-globe-simple"
      },
      {
        "Title": "IW4MAdmin Github",
        "Url": "https://github.com/RaidMax/IW4M-Admin/",
        "IconUrl": "github.svg",
        "IconId": null
      },
      {
        "Title": "IW4MAdmin Youtube",
        "Url": "https://www.youtube.com/watch?v=xpxEO4Qi0cQ",
        "IconUrl": "https://raw.githubusercontent.com/edent/SuperTinyIcons/master/images/svg/youtube.svg",
        "IconId": null
      }
    ],
    "IsEnabled": true
  },
  "Webfront": {
    "Enabled": true,
    "BindUrl": "http://0.0.0.0:1624",
    "ManualUrl": null,
    "CustomBranding": null,
    "EnableConnectionWhitelist": false,
    "ConnectionWhitelist": [],
    "PrimaryColor": "#117ac0",
    "SecondaryColor": "pink",
    "ThemePreset": "minimal",
    "PreventUserCustomization": false,
    "EnableColorCodes": false,
    "RequireTwoFactorForPrivilegedClients": false,
    "AllowMotdDismiss": true,
    "UseSsl": false,
    "SslCertificatePath": null,
    "SslCertificatePassword": null,
    "PermissionSets": {
      "User": [
        "HelpPage.Read",
        "ProfilePage.Read",
        "Interaction.Read",
        "ChatMessage.Read"
      ],
      "Trusted": [
        "HelpPage.Read",
        "ProfilePage.Read",
        "Penalty.Read",
        "Interaction.Read",
        "ClientLevel.Read",
        "ConsolePage.Read",
        "PrivilegedClientsPage.Read",
        "ChatMessage.Read"
      ],
      "Moderator": [
        "HelpPage.Read",
        "ProfilePage.Read",
        "Penalty.Read",
        "Interaction.Read",
        "ClientLevel.Read",
        "PrivilegedClientsPage.Read",
        "AdminMenu.Read",
        "RecentPlayersPage.Read",
        "ClientNote.Read",
        "ConsolePage.Read",
        "AdvancedSearch.Read",
        "ChatMessage.Read"
      ],
      "Administrator": [
        "HelpPage.Read",
        "ProfilePage.Read",
        "Penalty.Read",
        "Interaction.Read",
        "ClientLevel.Read",
        "PrivilegedClientsPage.Read",
        "AdminMenu.Read",
        "RecentPlayersPage.Read",
        "ClientNote.Read",
        "AdvancedSearch.Read",
        "MetaAliasUpdate.Read",
        "ClientGuid.Read",
        "ConsolePage.Read",
        "AuditPage.Read",
        "AntiCheat.Read",
        "ChatMessage.Read"
      ],
      "SeniorAdmin": [
        "*"
      ],
      "Owner": [
        "*"
      ],
      "Console": [
        "*"
      ]
    }
  },
  "EnableMultipleOwners": false,
  "EnableSteppedHierarchy": false,
  "UseLocalTranslations": false,
  "IgnoreBots": false,
  "EnableCustomSayName": false,
  "CustomSayName": null,
  "ContactUri": null,
  "EnableCustomParserEncoding": false,
  "CustomParserEncoding": null,
  "EnableCustomLocale": false,
  "CustomLocale": null,
  "CommandPrefix": "!",
  "BroadcastCommandPrefix": "@",
  "DatabaseProvider": "sqlite",
  "ConnectionString": null,
  "RConPollRate": 5000,
  "LatencyProbeIntervalMs": 30000,
  "LatencyEmaAlpha": 0.3,
  "MaximumTempBanTime": "30.00:00:00",
  "IngameAccentColorKey": "Cyan",
  "AutoMessagePeriod": 60,
  "AutoMessages": [],
  "GlobalRules": [],
  "DisallowedClientNames": [],
  "MapChangeDelaySeconds": 5,
  "BanDurations": [
    "01:00:00",
    "06:00:00",
    "1.00:00:00",
    "2.00:00:00",
    "7.00:00:00",
    "30.00:00:00"
  ],
  "MinimumAlertPermissions": {
    "EFInboxMessage": "Trusted",
    "ConnectionLost": "Administrator",
    "ConnectionRestored": "Administrator"
  },
  "PresetPenaltyReasons": {
    "afk": "Away from keyboard",
    "ci": "Connection interrupted. Reconnect"
  },
  "EnableImplicitAccountLinking": false,
  "RecentAliasIpLinkTimeLimit": "7.00:00:00",
  "MaxClientHistoryTime": "12:00:00",
  "ServerDataCollectionInterval": "00:05:00",
  "FailStateDetectionThreshold": "02:00:00",
  "FailStateMinPlayers": 1,
  "FailStateGracePeriod": null,
  "ServerConnectionAttempts": 6,
  "OverridePermissionLevelNames": {
    "User": "User",
    "Flagged": "Flagged",
    "Trusted": "Trusted",
    "Moderator": "Moderator",
    "Administrator": "Administrator",
    "SeniorAdmin": "SeniorAdmin",
    "Owner": "Owner",
    "Creator": "Creator",
    "Console": "Console",
    "Banned": "Banned"
  },
  "Servers": [],
  "MinimumNameLength": 3,
  "SubscriptionId": null,
  "IgnoreServerConnectionLost": false
};

// Shape of one entry in `Servers`; CONTROL fills the owned values.
export const IW4M_DEFAULT_SERVER = {
  "IPAddress": "127.0.0.1",
  "Port": 0,
  "Password": "",
  "Rules": [],
  "AutoMessages": [],
  "ManualLogPath": null,
  "RConParserVersion": "CoD4 X - win_mingw-x86 build 1056 Dec 12 2020",
  "EventParserVersion": "CoD4 X - win_mingw-x86 build 1056 Dec 12 2020",
  "ReservedSlotNumber": 0,
  "GameLogServerUrl": null,
  "CustomHostname": null
};
