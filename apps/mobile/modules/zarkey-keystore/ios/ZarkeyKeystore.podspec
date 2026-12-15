Pod::Spec.new do |s|
  s.name           = 'ZarkeyKeystore'
  s.version        = '0.1.0'
  s.summary        = 'Zarkey Keystore module (iOS stub)'
  s.description    = 'Placeholder that reports the module as not supported on iOS.'
  s.author         = ''
  s.homepage       = 'https://example.com'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.{h,m,mm,swift}'
end
