Pod::Spec.new do |s|
  s.name           = 'ZarkeyScanner'
  s.version        = '0.1.0'
  s.summary        = 'Zarkey QR scanner module (iOS stub)'
  s.description    = 'Placeholder: scanning is not supported on iOS yet.'
  s.author         = ''
  s.homepage       = 'https://example.com'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.{h,m,mm,swift}'
end
