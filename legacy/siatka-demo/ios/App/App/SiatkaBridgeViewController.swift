import UIKit
import Capacitor

@objc(SiatkaBridgeViewController)
class SiatkaBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(SiatkaBlePlugin())
    }
}
