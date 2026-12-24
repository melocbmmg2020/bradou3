Pod::Spec.new do |s|
  s.name           = 'BradouAlarme'
  s.version        = '3.0.0'
  s.summary        = 'Alarme de acionamento do Bradou'
  s.description    = 'Alarme de acionamento do Bradou (AlarmKit experimental no iOS 26+)'
  s.license        = 'UNLICENSED'
  s.author         = 'CBMMG / 5º BBM'
  s.homepage       = 'https://bombeiros.mg.gov.br'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = "**/*.{h,m,swift}"

  # AlarmKit (iOS 26+) é experimental: só compila com BRADOU_ALARMKIT=1 no
  # ambiente do build (ver eas.json, perfil "ios-alarmkit").
  condicoes = ENV['BRADOU_ALARMKIT'] == '1' ? 'BRADOU_ALARMKIT' : ''
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule',
    'SWIFT_ACTIVE_COMPILATION_CONDITIONS' => "$(inherited) #{condicoes}"
  }
end
