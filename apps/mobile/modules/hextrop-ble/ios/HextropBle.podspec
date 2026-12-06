Pod::Spec.new do |s|
  s.name           = 'HextropBle'
  s.version        = '0.1.0'
  s.summary        = 'Hextrop BLE mesh: peer-to-peer sync between nearby phones'
  s.description    = s.summary
  s.license        = 'MIT'
  s.author         = 'Hextrop'
  s.homepage       = 'https://github.com/WocialL/bhl-outdoorboys'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.frameworks     = 'CoreBluetooth'

  s.dependency 'ExpoModulesCore'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
