#import "ViewController.h"
#import <WebKit/WebKit.h>

static NSString *const kServerURLKey = @"RemoteControlServerURL";

@interface ViewController () <UITextFieldDelegate, WKNavigationDelegate>
// Kept for compatibility with upstream WDA's storyboard connections.
@property(weak, nonatomic) IBOutlet UILabel *orentationLabel;
@property(weak, nonatomic) IBOutlet UIButton *button;
@property(nonatomic, strong) UITextField *addressField;
@property(nonatomic, strong) WKWebView *webView;
@property(nonatomic, strong) UILabel *statusLabel;
@end

@implementation ViewController

- (IBAction)deadlockApp:(id)sender {}
- (IBAction)didTapButton:(UIButton *)button {}
- (IBAction)goToDeepHierarchy:(id)sender {}
- (IBAction)showCoordinateProbe:(id)sender {}

- (void)viewDidLoad
{
  [super viewDidLoad];
  self.title = @"iOS Remote Control";
  self.view.backgroundColor = UIColor.systemBackgroundColor;
  for (UIView *view in self.view.subviews.copy) {
    [view removeFromSuperview];
  }

  self.addressField = [UITextField new];
  self.addressField.translatesAutoresizingMaskIntoConstraints = NO;
  self.addressField.borderStyle = UITextBorderStyleRoundedRect;
  self.addressField.keyboardType = UIKeyboardTypeURL;
  self.addressField.autocapitalizationType = UITextAutocapitalizationTypeNone;
  self.addressField.autocorrectionType = UITextAutocorrectionTypeNo;
  self.addressField.clearButtonMode = UITextFieldViewModeWhileEditing;
  self.addressField.returnKeyType = UIReturnKeyGo;
  self.addressField.placeholder = @"http://Mac-IP:8787";
  self.addressField.accessibilityLabel = @"Mac Server Address";
  self.addressField.delegate = self;

  UIButton *goButton = [UIButton buttonWithType:UIButtonTypeSystem];
  goButton.translatesAutoresizingMaskIntoConstraints = NO;
  [goButton setTitle:@"连接" forState:UIControlStateNormal];
  goButton.titleLabel.font = [UIFont boldSystemFontOfSize:16];
  [goButton addTarget:self action:@selector(connectToServer) forControlEvents:UIControlEventTouchUpInside];

  UIButton *reloadButton = [UIButton buttonWithType:UIButtonTypeSystem];
  reloadButton.translatesAutoresizingMaskIntoConstraints = NO;
  [reloadButton setImage:[UIImage systemImageNamed:@"arrow.clockwise"] forState:UIControlStateNormal];
  reloadButton.accessibilityLabel = @"刷新网页";
  [reloadButton addTarget:self action:@selector(reloadPage) forControlEvents:UIControlEventTouchUpInside];

  UIStackView *toolbar = [[UIStackView alloc] initWithArrangedSubviews:@[self.addressField, goButton, reloadButton]];
  toolbar.translatesAutoresizingMaskIntoConstraints = NO;
  toolbar.axis = UILayoutConstraintAxisHorizontal;
  toolbar.spacing = 8;

  self.statusLabel = [UILabel new];
  self.statusLabel.translatesAutoresizingMaskIntoConstraints = NO;
  self.statusLabel.font = [UIFont systemFontOfSize:12 weight:UIFontWeightMedium];
  self.statusLabel.textColor = UIColor.secondaryLabelColor;
  self.statusLabel.text = @"准备连接 Mac Server";

  WKWebViewConfiguration *configuration = [WKWebViewConfiguration new];
  configuration.websiteDataStore = WKWebsiteDataStore.defaultDataStore;
  self.webView = [[WKWebView alloc] initWithFrame:CGRectZero configuration:configuration];
  self.webView.translatesAutoresizingMaskIntoConstraints = NO;
  self.webView.navigationDelegate = self;
  self.webView.allowsBackForwardNavigationGestures = YES;
  self.webView.accessibilityLabel = @"iOS Remote Control Web Console";

  [self.view addSubview:toolbar];
  [self.view addSubview:self.statusLabel];
  [self.view addSubview:self.webView];
  UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
  [NSLayoutConstraint activateConstraints:@[
    [toolbar.topAnchor constraintEqualToAnchor:safe.topAnchor constant:8],
    [toolbar.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor constant:12],
    [toolbar.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor constant:-12],
    [goButton.widthAnchor constraintEqualToConstant:56],
    [reloadButton.widthAnchor constraintEqualToConstant:40],
    [self.statusLabel.topAnchor constraintEqualToAnchor:toolbar.bottomAnchor constant:5],
    [self.statusLabel.leadingAnchor constraintEqualToAnchor:toolbar.leadingAnchor],
    [self.statusLabel.trailingAnchor constraintEqualToAnchor:toolbar.trailingAnchor],
    [self.webView.topAnchor constraintEqualToAnchor:self.statusLabel.bottomAnchor constant:5],
    [self.webView.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
    [self.webView.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
    [self.webView.bottomAnchor constraintEqualToAnchor:self.view.bottomAnchor],
  ]];

  NSString *savedURL = [NSUserDefaults.standardUserDefaults stringForKey:kServerURLKey];
  NSString *defaultURL = [NSBundle.mainBundle objectForInfoDictionaryKey:kServerURLKey];
  self.addressField.text = savedURL.length > 0 ? savedURL : defaultURL;
  [self connectToServer];
}

- (BOOL)textFieldShouldReturn:(UITextField *)textField
{
  [textField resignFirstResponder];
  [self connectToServer];
  return YES;
}

- (void)connectToServer
{
  NSString *value = [self.addressField.text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  if (value.length == 0) {
    [self showError:@"请输入 Mac Server地址"];
    return;
  }
  if (![value containsString:@"://"]) {
    value = [@"http://" stringByAppendingString:value];
    self.addressField.text = value;
  }
  NSURL *url = [NSURL URLWithString:value];
  if (!url || ![@[@"http", @"https"] containsObject:url.scheme.lowercaseString]) {
    [self showError:@"地址无效，只支持 http 或 https"];
    return;
  }
  NSArray<NSString *> *parts = [url.host componentsSeparatedByString:@"."];
  NSInteger lastOctet = parts.count == 4 ? parts[3].integerValue : 0;
  BOOL isAllowedLANAddress = parts.count == 4
    && [parts[0] isEqualToString:@"192"]
    && [parts[1] isEqualToString:@"168"]
    && [parts[2] isEqualToString:@"50"]
    && lastOctet >= 1
    && lastOctet <= 254;
  if (!isAllowedLANAddress) {
    [self showError:@"仅允许访问 192.168.50.0/24 局域网地址"];
    return;
  }
  [NSUserDefaults.standardUserDefaults setObject:value forKey:kServerURLKey];
  self.statusLabel.text = @"正在连接…";
  self.statusLabel.textColor = UIColor.secondaryLabelColor;
  NSURLRequest *request = [NSURLRequest requestWithURL:url cachePolicy:NSURLRequestReloadIgnoringLocalCacheData timeoutInterval:15.0];
  [self.webView loadRequest:request];
}

- (void)reloadPage
{
  self.webView.URL ? [self.webView reloadFromOrigin] : [self connectToServer];
}

- (void)showError:(NSString *)message
{
  self.statusLabel.text = message;
  self.statusLabel.textColor = UIColor.systemRedColor;
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation
{
  self.statusLabel.text = [NSString stringWithFormat:@"已连接：%@", webView.URL.host ?: @"Mac Server"];
  self.statusLabel.textColor = UIColor.systemGreenColor;
}

- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error
{
  [self showError:[NSString stringWithFormat:@"连接失败：%@", error.localizedDescription]];
}

- (void)webView:(WKWebView *)webView didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error
{
  [self showError:[NSString stringWithFormat:@"连接失败：%@", error.localizedDescription]];
}

@end
