/**
 * Plugin de configuração do Bradou para iOS:
 *  1. App Group compartilhado entre o app e a extensão (áudio da notificação);
 *  2. extensão "BradouNSE" (Notification Service Extension) no projeto Xcode;
 *  3. entitlement de Critical Alerts SOMENTE se IOS_CRITICAL=1 (após a Apple aprovar);
 *  4. textos de permissão do AlarmKit (iOS 26, experimental).
 */
const fs = require('fs');
const path = require('path');
const { withDangerousMod, withEntitlementsPlist, withInfoPlist, withXcodeProject } = require('expo/config-plugins');

const ALVO = 'BradouNSE';
const ORIGEM = path.join(__dirname, '..', 'ios-extensao', ALVO);

const grupoDe = (config) => `group.${config.ios.bundleIdentifier}`;
const critico = () => process.env.IOS_CRITICAL === '1';

function comEntitlements(config) {
  return withEntitlementsPlist(config, (c) => {
    const g = grupoDe(c);
    const atuais = c.modResults['com.apple.security.application-groups'] || [];
    if (!atuais.includes(g)) c.modResults['com.apple.security.application-groups'] = [...atuais, g];
    if (critico()) c.modResults['com.apple.developer.usernotifications.critical-alerts'] = true;
    return c;
  });
}

function comInfoPlist(config) {
  return withInfoPlist(config, (c) => {
    c.modResults.BradouAppGroup = grupoDe(c);
    c.modResults.NSAlarmKitUsageDescription =
      'O Bradou usa alarmes do sistema para avisar a guarnição de um acionamento mesmo com o iPhone bloqueado ou no silencioso.';
    return c;
  });
}

function comArquivos(config) {
  return withDangerousMod(config, [
    'ios',
    async (c) => {
      const destino = path.join(c.modRequest.platformProjectRoot, ALVO);
      fs.mkdirSync(destino, { recursive: true });
      fs.copyFileSync(path.join(ORIGEM, 'NotificationService.swift'), path.join(destino, 'NotificationService.swift'));
      const info = fs.readFileSync(path.join(ORIGEM, 'Info.plist'), 'utf8').replace('__APP_GROUP__', grupoDe(c));
      fs.writeFileSync(path.join(destino, 'Info.plist'), info);
      const ent = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
        '<plist version="1.0"><dict>',
        `  <key>com.apple.security.application-groups</key><array><string>${grupoDe(c)}</string></array>`,
        critico() ? '  <key>com.apple.developer.usernotifications.critical-alerts</key><true/>' : '',
        '</dict></plist>',
      ].join('\n');
      fs.writeFileSync(path.join(destino, `${ALVO}.entitlements`), ent);
      return c;
    },
  ]);
}

function comAlvoXcode(config) {
  return withXcodeProject(config, (c) => {
    const proj = c.modResults;
    if (proj.pbxTargetByName(ALVO)) return c;

    const objetos = proj.hash.project.objects;
    objetos.PBXTargetDependency = objetos.PBXTargetDependency || {};
    objetos.PBXContainerItemProxy = objetos.PBXContainerItemProxy || {};

    const grupo = proj.addPbxGroup(['NotificationService.swift', 'Info.plist', `${ALVO}.entitlements`], ALVO, ALVO);
    const grupos = objetos.PBXGroup;
    for (const k of Object.keys(grupos)) {
      if (typeof grupos[k] === 'object' && grupos[k].name === undefined && grupos[k].path === undefined) {
        proj.addToPbxGroup(grupo.uuid, k); // grupo raiz do projeto
      }
    }

    const bundleId = `${c.ios.bundleIdentifier}.${ALVO}`;
    // "app_extension" também cria a fase "Embed App Extensions" no app principal
    const alvo = proj.addTarget(ALVO, 'app_extension', ALVO, bundleId);
    proj.addBuildPhase(['NotificationService.swift'], 'PBXSourcesBuildPhase', 'Sources', alvo.uuid);
    proj.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', alvo.uuid);
    proj.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', alvo.uuid);

    const confs = proj.pbxXCBuildConfigurationSection();
    for (const k of Object.keys(confs)) {
      const bs = confs[k].buildSettings;
      if (!bs || bs.PRODUCT_NAME !== `"${ALVO}"`) continue;
      Object.assign(bs, {
        CODE_SIGN_ENTITLEMENTS: `${ALVO}/${ALVO}.entitlements`,
        CODE_SIGN_STYLE: 'Automatic',
        INFOPLIST_FILE: `${ALVO}/Info.plist`,
        IPHONEOS_DEPLOYMENT_TARGET: '15.1',
        MARKETING_VERSION: c.version || '1.0.0',
        CURRENT_PROJECT_VERSION: c.ios.buildNumber || '1',
        PRODUCT_BUNDLE_IDENTIFIER: bundleId,
        SWIFT_VERSION: '5.0',
        TARGETED_DEVICE_FAMILY: '"1"',
        SKIP_INSTALL: 'YES',
      });
    }
    return c;
  });
}

module.exports = function withBradouIOS(config) {
  config = comEntitlements(config);
  config = comInfoPlist(config);
  config = comArquivos(config);
  config = comAlvoXcode(config);
  return config;
};
